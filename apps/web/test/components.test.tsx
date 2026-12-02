import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ShotCreate, type FeedbackTag } from '@beanz/shared';
import { FeedbackChips } from '../src/components/FeedbackChips';
import { MachineForm } from '../src/components/MachineForm';
import { RecommendationCard } from '../src/components/RecommendationCard';
import { ShotLogForm } from '../src/components/ShotLogForm';
import { applyTagToggle, formatSetting, scaleSummary, statusWords } from '../src/lib/format';
import { machines, prediction } from '../src/mock/data';

const express = machines[0]!;
const niche = machines[1]!;

function Chips() {
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  return (
    <>
      <p id="l">Taste</p>
      <FeedbackChips value={tags} onChange={setTags} labelledBy="l" />
      <output data-testid="out">{tags.join(',')}</output>
    </>
  );
}

describe('FeedbackChips', () => {
  it('renders all eight tags as toggle buttons', () => {
    render(<Chips />);
    const group = screen.getByRole('group', { name: 'Taste' });
    expect(within(group).getAllByRole('button')).toHaveLength(8);
  });

  it('toggles tags and keeps too fast / too slow exclusive', async () => {
    const user = userEvent.setup();
    render(<Chips />);
    await user.click(screen.getByTestId('chip-sour'));
    await user.click(screen.getByTestId('chip-too_fast'));
    expect(screen.getByTestId('chip-sour')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('out')).toHaveTextContent('sour,too_fast');
    await user.click(screen.getByTestId('chip-too_slow'));
    expect(screen.getByTestId('chip-too_fast')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('out')).toHaveTextContent('sour,too_slow');
  });
});

describe('RecommendationCard', () => {
  it('shows the setting, range, recipe and an aria-live region', async () => {
    const user = userEvent.setup();
    render(<RecommendationCard machine={express} prediction={prediction} />);
    expect(screen.getByTestId('rec-setting')).toHaveTextContent('5');
    expect(screen.getByText(/likely 4–6 on your Barista Express/)).toBeInTheDocument();
    expect(screen.getByTestId('rec-dose')).toHaveTextContent('18 g');
    expect(screen.getByText('36 g')).toBeInTheDocument();
    expect(screen.getByTestId('rec-setting').closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText(prediction.reasons[1]!)).not.toBeVisible();
    await user.click(screen.getByTestId('rec-why-toggle'));
    expect(screen.getByText(prediction.reasons[1]!)).toBeVisible();
  });

  it('badge follows the model status, not confidence alone (bug 3)', () => {
    // One fast shot: confidence is still low, but this is no longer a first guess.
    const { rerender } = render(<RecommendationCard machine={express} prediction={{ ...prediction, status: 'fast', shotsUsed: 1, confidence: 0.37 }} />);
    expect(screen.getByTestId('rec-confidence')).toHaveTextContent('Go finer');
    expect(screen.getByTestId('rec-expected-time')).toHaveTextContent('37% confident');
    rerender(<RecommendationCard machine={express} prediction={{ ...prediction, status: 'start', shotsUsed: 0, confidence: 0.3 }} />);
    expect(screen.getByTestId('rec-confidence')).toHaveTextContent('First guess');
  });

  it('recipe comes before the reasons (UX_DESIGN §5.3 order, keeps it above the fold)', () => {
    render(<RecommendationCard machine={express} prediction={prediction} />);
    const recipe = screen.getByTestId('rec-dose');
    const why = screen.getByText(prediction.reasons[0]!);
    expect(recipe.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ShotLogForm', () => {
  it('is prefilled and submits a payload that matches ShotCreate', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ShotLogForm machine={express} bagId="a0000000-0000-4000-8000-000000000001" recommended={5} expectedTime={27.5} onSave={onSave} />);
    expect(screen.getByTestId('shot-grind')).toHaveValue('5');
    expect(screen.getByTestId('shot-dose')).toHaveValue('18');
    expect(screen.getByTestId('shot-time')).toHaveAttribute('inputmode', 'decimal');
    await user.click(screen.getByTestId('grind-finer'));
    await user.type(screen.getByTestId('shot-time'), '27.5');
    await user.type(screen.getByTestId('shot-yield'), '36');
    await user.click(screen.getByTestId('chip-great'));
    await user.click(screen.getByTestId('rating-5'));
    await user.click(screen.getByTestId('shot-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    const shot = onSave.mock.calls[0]![0];
    expect(ShotCreate.safeParse(shot).success).toBe(true);
    expect(shot).toMatchObject({ grindSetting: 4, doseG: 18, timeS: 27.5, yieldG: 36, feedbackTags: ['great'], rating: 5, predictedSetting: 5 });
  });

  it('blocks an impossible dose with an inline error', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ShotLogForm machine={express} bagId="a0000000-0000-4000-8000-000000000001" recommended={5} expectedTime={27.5} onSave={onSave} />);
    await user.clear(screen.getByTestId('shot-dose'));
    await user.type(screen.getByTestId('shot-dose'), '90');
    await user.click(screen.getByTestId('shot-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('shot-dose')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a dose between 1 and 40 g')).toBeInTheDocument();
  });
});

describe('MachineForm', () => {
  it('rejects a scale whose finest is not below its coarsest', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MachineForm initial={express} submitLabel="Save" onSubmit={onSubmit} />);
    await user.clear(screen.getByTestId('machine-scale-max'));
    await user.type(screen.getByTestId('machine-scale-max'), '1');
    await user.click(screen.getByTestId('machine-save'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Coarsest must be higher than finest')).toBeInTheDocument();
  });

  it('submits a stepless machine with the secondary adjustment turned off', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MachineForm initial={express} submitLabel="Save" onSubmit={onSubmit} />);
    await user.click(screen.getByTestId('machine-adjust-stepless'));
    await user.click(screen.getByTestId('machine-secondary-toggle'));
    await user.click(screen.getByTestId('machine-save'));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Barista Express', stepped: false, secondaryAdjustment: null, scaleMin: 1, scaleMax: 16 }));
  });
});

describe('format helpers', () => {
  it('formats settings to the machine step', () => {
    expect(formatSetting(4, 1)).toBe('4');
    expect(formatSetting(12.5, 0.5)).toBe('12.5');
    expect(formatSetting(12.25, 0.25)).toBe('12.25');
    expect(scaleSummary(niche)).toBe('0–50, stepless, marked every 0.5');
  });

  it('applyTagToggle clears the contradicting tag', () => {
    expect(applyTagToggle(['too_slow', 'too_fast'], ['too_slow'])).toEqual(['too_fast']);
    expect(applyTagToggle(['bitter', 'great'], ['bitter'])).toEqual(['bitter', 'great']);
  });

  it('statusWords: first guess only before any shot is used', () => {
    expect(statusWords({ status: 'start', shotsUsed: 0, confidence: 0.3 })).toBe('First guess');
    expect(statusWords({ status: 'start', shotsUsed: 0, confidence: 0.5 })).toBe('Good starting point');
    expect(statusWords({ status: 'fast', shotsUsed: 1, confidence: 0.2 })).toBe('Go finer');
    expect(statusWords({ status: 'slow', shotsUsed: 2, confidence: 0.2 })).toBe('Go coarser');
    expect(statusWords({ status: 'taste', shotsUsed: 2, confidence: 0.5 })).toBe('Fine-tuning');
    expect(statusWords({ status: 'dialed', shotsUsed: 3, confidence: 0.3 })).toBe('Dialled in');
  });
});
