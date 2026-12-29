import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router';
import App from './App';
import bank from './data/questions.js';
import matching from './data/mcqMatching.js';
import vignettes from './data/mcqVignettes.js';
import chapters from './data/dsm5trSelfExamQuestions.js';

// Keep real questions and grading keys, but reach every end screen in three answers.
vi.mock('./data/questions.js', async original => ({ default: (await original()).default.slice(0, 3) }));
vi.mock('./data/mcqMatching.js', async original => {
  const set = (await original()).default[0];
  return { default: [{ ...set, items: set.items.slice(0, 3) }] };
});
vi.mock('./data/mcqVignettes.js', async original => {
  const vignette = (await original()).default.find(item => item.questions.length >= 3);
  return { default: [{ ...vignette, questions: vignette.questions.slice(0, 3) }] };
});
vi.mock('./data/dsm5trSelfExamQuestions.js', async original => {
  const module = await original();
  return { default: [{ ...module.default[0], questions: module.default[0].questions.slice(0, 3) }],
    dsm5trSelfExamQuestions: module.dsm5trSelfExamQuestions.slice(0, 3) };
});

const mount = () => render(<BrowserRouter><App /></BrowserRouter>);
const button = name => screen.getByRole('button', { name });
const profile = () => JSON.parse(localStorage.getItem('psychiatry-study-profiles-v1')).profiles.tester;
beforeEach(() => {
  localStorage.clear();
  const mcqProgress = {
    bookmarks: Object.fromEntries(bank.map(q => [q.id, true])),
    questions: Object.fromEntries(bank.map(q => [q.id, { attempts: 2, wrongCount: 2, consecutiveWrong: 2 }])),
  };
  localStorage.setItem('psychiatry-study-profiles-v1', JSON.stringify({
    version: 1, activeProfileId: 'tester', profiles: { tester: { id: 'tester', name: 'Tester', mcqProgress } },
  }));
});
afterEach(cleanup);

async function leaveAndReturn(user, view) {
  await user.click(view.container.querySelector('.rail-home'));
  await user.click(await screen.findByText('Πολλαπλής Επιλογής', { selector: '.home-modules *' }));
}

async function answerClassic(user, view, correct) {
  const stem = view.container.querySelector('.question-stem').textContent;
  const question = bank.find(q => q.stem === stem);
  const option = correct ? question.correct : (question.correct + 1) % question.options.length;
  await user.click(within(view.container.querySelector('.options-list')).getByText(question.options[option], { exact: true }));
  await user.click(button('Καταχώρηση'));
  return question.id;
}

it.each(['random', 'daily', 'bookmarks', 'weakness', 'sprint'])('resumes and finishes %s, retries exactly its misses, then starts fresh', async mode => {
  const user = userEvent.setup();
  window.history.replaceState({}, '', '/mcq/' + mode);
  let view = mount();
  await screen.findByRole('button', { name: 'Καταχώρηση' });
  const first = await answerClassic(user, view, false);
  await user.click(button('Επόμενη ερώτηση'));
  const secondStem = view.container.querySelector('.question-stem').textContent;
  await leaveAndReturn(user, view);
  expect(view.container.querySelector('.question-stem')).toHaveTextContent(secondStem);
  view.unmount();
  view = mount();
  await screen.findByRole('button', { name: 'Καταχώρηση' });
  expect(view.container.querySelector('.question-stem')).toHaveTextContent(secondStem);
  // Grade the last item before the middle one. A remaining blank prevents completion.
  await user.click(button('Επόμενη ερώτηση'));
  await answerClassic(user, view, true);
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(button('Προηγούμενη ερώτηση'));
  const second = await answerClassic(user, view, false);
  const results = mode === 'sprint' ? within(screen.getByRole('dialog')) : screen;
  await user.click(results.getByRole('button', { name: 'Εξάσκηση μόνο των λαθών (2)' }));
  expect(view.container.querySelector('.option-btn.selected')).toBeNull();
  const miss = await answerClassic(user, view, false);
  await user.click(button('Επόμενη ερώτηση'));
  view.unmount();
  view = mount();
  await screen.findByRole('button', { name: 'Καταχώρηση' });
  expect(view.container.querySelector('.mcq-q-index')).toHaveTextContent('2 / 2');
  const recovered = await answerClassic(user, view, true);
  expect(new Set([miss, recovered])).toEqual(new Set([first, second]));
  await user.click(button('Επανάληψη των υπόλοιπων 1 λαθών'));
  expect(await answerClassic(user, view, true)).toBe(miss);
  expect(screen.getByText('Όλες οι απαντήσεις σωστές!')).toBeTruthy();
  await user.click(button('Νέα συνεδρία εξάσκησης'));
  expect(view.container.querySelector('.mcq-q-index')).toHaveTextContent('1 / 2');
  expect(button('Καταχώρηση')).toBeDisabled();
  await user.click(button('Επιστροφή στο αρχικό τεστ'));
  await user.click(mode === 'sprint' ? within(screen.getByRole('dialog')).getByRole('button', { name: /Επόμενο Mini-test/ }) : button('Νέα συνεδρία'));
  expect(button('Καταχώρηση')).toBeDisabled();
  expect(view.container.querySelector('.mcq-q-index')).toHaveTextContent('1 / 3');
  if (mode === 'sprint') expect(profile().mcqProgress.sprintSessions.filter(item => item.completedAt)).toHaveLength(1);
}, 20000);

it.each(['matching', 'vignettes', 'dsm5'])('resumes %s and offers a retry and fresh session after all items are graded', async mode => {
  const user = userEvent.setup();
  window.history.replaceState({}, '', '/mcq/' + mode);
  let view = mount();
  const matchingMode = mode === 'matching';
  const vignetteMode = mode === 'vignettes';
  if (matchingMode) {
    await waitFor(() => expect(view.container.querySelector('.structured-options button')).toBeTruthy());
    await user.click(view.container.querySelector('.structured-options button'));
  } else if (vignetteMode) {
    await waitFor(() => expect(view.container.querySelector('.vignette-open-card')).toBeTruthy());
    await user.click(view.container.querySelector('.vignette-open-card'));
    await user.click(button(/Έναρξη ερωτήσεων/));
  } else await user.click(await screen.findByRole('button', { name: /Κεφάλαιο 1:/ }));
  for (let index = 0; index < 3; index++) {
    if (index === 1) {
      const stem = view.container.querySelector('.structured-question').textContent;
      await leaveAndReturn(user, view);
      view.unmount();
      view = mount();
      await waitFor(() => expect(view.container.querySelector('.structured-question')?.textContent).toBe(stem));
    }
    const question = matchingMode ? matching[0].items[index] : vignetteMode ? vignettes[0].questions[index] : chapters[0].questions[index];
    const choices = matchingMode ? matching[0].choices.map(c => ({ id: c.id, label: c.label })) : question.options.map((label, id) => ({ id, label }));
    const keys = [].concat(question.correct);
    const picks = index === 1 ? choices.filter(c => keys.includes(c.id)) : [choices.find(c => !keys.includes(c.id))];
    for (const pick of picks) await user.click(screen.getByText(pick.label, { exact: true }));
    await user.click(button(/Καταχώρηση/));
    if (index < 2) await user.click(view.container.querySelector('.structured-actions-group button:last-child') || button('Επόμενη ερώτηση'));
  }
  if (vignetteMode) await user.click(button('Submit'));
  const results = mode === 'dsm5' ? within(screen.getByRole('dialog')) : screen;
  await user.click(results.getByRole('button', { name: 'Εξάσκηση μόνο των λαθών (2)' }));
  await user.click(view.container.querySelector('.option-btn'));
  await user.click(button('Καταχώρηση'));
  await user.click(button('Επόμενη ερώτηση'));
  view.unmount();
  view = mount();
  await screen.findByRole('button', { name: 'Καταχώρηση' });
  expect(view.container.querySelector('.mcq-q-index')).toHaveTextContent('2 / 2');
  await user.click(view.container.querySelector('.option-btn'));
  await user.click(button('Καταχώρηση'));
  await user.click(button('Νέα συνεδρία στην αρχική λειτουργία'));
  if (matchingMode) expect(view.container.querySelector('.choice-card.selected')).toBeNull();
  if (vignetteMode) await user.click(button(/Έναρξη ερωτήσεων/));
  if (mode === 'dsm5') await user.click(button(/Κεφάλαιο 1:/));
  expect(button(/Καταχώρηση/)).toBeDisabled();
}, 20000);
