import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { KAIZEN_SAVING_TYPES, type KaizenSavingCalc, type KaizenSavingLine, type KaizenSavingType } from '@audit5s/contracts';
import {
  SAVING_SECS,
  SAVING_TYPES,
  calcSavingLine,
  formatRupees,
  missingSavingInputs,
  savingFieldShown,
  upgradeSavingLine,
  newSavingLine,
  savingSummary,
  type SavingField,
  type SavingOption,
} from '@audit5s/domain';
import { Button, Field, Input, Select } from '@/components/ui';

/** Lines per Kaizen, as on the phone: the working stays inside the contract's cap. */
const MAX_LINES = 10;

export interface SavingCalcResult {
  annualSaving: number;
  implementationCost: number;
  savingCalc: KaizenSavingCalc;
}

/**
 * The savings calculator on the web form: the phone's (`saving-calculator.tsx`), with the
 * same domain arithmetic (`packages/domain` kaizen-savings). "Use this saving" hands the
 * form the annual saving, the cost to implement and the working to keep with the Kaizen.
 *
 * The cost to implement is typed in each saving, below its inputs and above its working
 * (owner, 2026-11-30), optional; it comes off the first year's saving only, as it is paid once.
 */
export function SavingCalculator({
  initial,
  initialCost,
  onUse,
}: {
  initial: readonly KaizenSavingLine[] | null;
  /**
   * The Kaizen's cost to implement as saved. A calculation kept while the cost was one box for
   * the whole Kaizen holds it in no saving: it opens on the first one, so it is not lost.
   */
  initialCost: number | null;
  onUse: (result: SavingCalcResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<KaizenSavingLine[]>(() => withCost(initial ?? [], initialCost));
  const box = useRef<HTMLDivElement>(null);
  /**
   * A saving was just added from the picker at the top: it goes in at the bottom, so the page
   * brings it into view and puts the cursor in its first box.
   */
  const added = useRef(false);
  useLayoutEffect(() => {
    if (!added.current) return;
    added.current = false;
    const editors = box.current?.querySelectorAll<HTMLElement>('[data-saving-line]');
    const last = editors?.[editors.length - 1];
    last?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    last?.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
  }, [lines.length]);

  const canAdd = lines.length < MAX_LINES;
  /** The new saving goes in at the bottom, and the page goes to it (above). */
  const add = (type: KaizenSavingType) => {
    added.current = true;
    setLines((all) => [...all, newSavingLine(type)]);
  };

  if (!open) {
    return (
      <div className="space-y-3">
        {/* After "Use this saving" too, at the top: another saving is added from here, without
            first finding "Change the calculation" (owner, 2026-12-03). Picking one opens the
            calculator with it added and ready to fill. */}
        {initial?.length && canAdd ? (
          <div className="border-2 border-ink bg-chip p-3">
            <Field label="+ Add another saving">
              <AddSaving
                onAdd={(type) => {
                  add(type);
                  setOpen(true);
                }}
              />
            </Field>
          </div>
        ) : null}
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          {initial ? 'Change the calculation' : 'Calculate the saving'}
        </Button>
      </div>
    );
  }

  const summary = savingSummary(lines);
  const names = lineNames(lines);
  const setValue = (index: number, values: KaizenSavingLine['values']) =>
    setLines((all) => all.map((line, i) => (i === index ? { ...line, values: { ...line.values, ...values } } : line)));

  return (
    <div ref={box} className="space-y-4 border border-rule-soft p-4">
      <p className="text-sm text-ink-2">
        Pick what the Kaizen saved and fill in the numbers. The working is kept with the Kaizen, so the reviewer can see it.
      </p>
      {canAdd ? (
        // At the top and marked out, so another saving is one step away (owner, 2026-12-01).
        <div className="border-2 border-ink bg-chip p-3">
          <Field label={lines.length ? '+ Add another saving' : '+ What did it save?'}>
            <AddSaving onAdd={add} />
          </Field>
        </div>
      ) : null}
      {lines.map((line, index) => (
        <SavingLineEditor
          key={index}
          line={line}
          // Also just above the last saving's type, as on the phone: the box at the top is out
          // of view by then, and one Kaizen often saves in more than one way (owner, 2026-12-03).
          adder={canAdd && index === lines.length - 1 ? <AddSaving onAdd={add} label="+ Add another saving" /> : null}
          onChange={(values) => setValue(index, values)}
          onRemove={() => setLines((all) => all.filter((_, i) => i !== index))}
        />
      ))}
      {summary && lines.length > 1 ? (
        // Each saving's share, then their sum: the figures the total is made of.
        <table className="w-full border border-rule-soft text-sm">
          <thead className="bg-chip">
            <tr>
              <th className="p-2 text-left font-semibold text-ink">Saving</th>
              <th className="p-2 text-right font-semibold text-ink">Annual saving</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className="border-t border-rule-soft">
                <td className="p-2 text-ink">{names[i]}</td>
                <td className="gb-data p-2 text-right text-ink">{formatRupees(lineAnnual(line))}</td>
              </tr>
            ))}
            <tr className="border-t border-rule-soft bg-chip">
              <td className="p-2 font-semibold text-ink">Total of {lines.length} savings</td>
              <td className="gb-data p-2 text-right font-semibold text-ink">{formatRupees(summary.annualSaving)}</td>
            </tr>
          </tbody>
        </table>
      ) : null}
      {summary ? (
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="gb-label">{lines.length > 1 ? `Total of ${lines.length} savings, per year` : 'Annual saving'}</dt>
            <dd className="gb-data text-lg font-semibold text-ink">{formatRupees(summary.annualSaving)}</dd>
          </div>
          <div>
            <dt className="gb-label">Saving in the first year</dt>
            <dd className="gb-data text-lg font-semibold text-ink">{formatRupees(summary.firstYearSaving)}</dd>
            <dd className="text-xs text-ink-2">Annual saving − cost of implementation</dd>
          </div>
          <div>
            <dt className="gb-label">Saving from the second year on</dt>
            <dd className="gb-data text-lg font-semibold text-ink">{formatRupees(summary.annualSaving)}</dd>
            <dd className="text-xs text-ink-2">The annual saving: the cost is paid only once</dd>
          </div>
        </dl>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!summary}
          onClick={() => {
            if (!summary) return;
            onUse({
              annualSaving: summary.annualSaving,
              implementationCost: summary.implementationCost,
              savingCalc: { lines, working: summary.working },
            });
            setOpen(false);
          }}
        >
          Use this saving
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Close
        </Button>
      </div>
    </div>
  );
}

/** The saving-type picker: choosing a type adds that saving. */
function AddSaving({ onAdd, label }: { onAdd: (type: KaizenSavingType) => void; label?: string }) {
  return (
    <Select
      value=""
      aria-label={label ?? 'Type of saving'}
      onChange={(event) => {
        const type = event.target.value as KaizenSavingType;
        if (!type) return;
        event.currentTarget.blur();
        onAdd(type);
      }}
    >
      <option value="">{label ?? 'Choose…'}</option>
      {KAIZEN_SAVING_TYPES.map((type) => (
        <option key={type} value={type}>
          {SAVING_TYPES[type].label}: {SAVING_TYPES[type].title}
        </option>
      ))}
    </Select>
  );
}

/** Each saving's name; a type added twice is numbered (Motion, Motion 2), as on the phone. */
function lineNames(lines: readonly KaizenSavingLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const n = (seen.get(line.type) ?? 0) + 1;
    seen.set(line.type, n);
    const label = SAVING_TYPES[line.type].label;
    return n > 1 ? `${label} ${n}` : label;
  });
}

/** What one saving adds to the yearly total: hard and soft only, as `savingTotals` counts it. */
function lineAnnual(line: KaizenSavingLine): number | null {
  const result = calcSavingLine(line);
  return result && (result.cls === 'hard' || result.cls === 'soft') ? result.year : null;
}

/** A cost kept for the whole Kaizen, put on its first saving when no saving holds one. */
function withCost(lines: readonly KaizenSavingLine[], cost: number | null): KaizenSavingLine[] {
  const held = lines.some((line) => Number(line.values.inv) > 0);
  if (held || !cost || !lines[0]) return [...lines];
  return [{ ...lines[0], values: { ...lines[0].values, inv: cost } }, ...lines.slice(1)];
}

function SavingLineEditor({
  line,
  adder,
  onChange,
  onRemove,
}: {
  line: KaizenSavingLine;
  /** "Add another saving", just above this saving's type; null where it is not offered. */
  adder: ReactNode;
  onChange: (values: KaizenSavingLine['values']) => void;
  onRemove: () => void;
}) {
  const type = SAVING_TYPES[line.type];
  const result = calcSavingLine(line);
  const missing = result ? [] : missingSavingInputs(line);
  const shown = upgradeSavingLine(line).values; // older saved lines read with today's fields
  const value = (key: string, def: string | number = '') => String(shown[key] ?? def);
  const pickers = new Set<string>();

  /** A time unit converts the number already typed (30 sec → 0.5 min), as the source does. */
  const changeUnit = (key: string, time: boolean | undefined, to: string) => {
    const from = value(key);
    const next: KaizenSavingLine['values'] = { [key]: to };
    if (time && from !== to) {
      for (const f of type.fields) {
        const x = Number(line.values[f.id]);
        if (f.units?.key === key && line.values[f.id] !== '' && Number.isFinite(x)) {
          next[f.id] = +((x * (SAVING_SECS[from] ?? 1)) / (SAVING_SECS[to] ?? 1)).toFixed(4);
        }
      }
    }
    onChange(next);
  };

  const choice = (label: string, opts: readonly SavingOption[], current: string, set: (v: string) => void) => (
    <Field key={label} label={label}>
      <Select value={current} onChange={(event) => set(event.target.value)}>
        {opts.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    </Field>
  );

  const input = (f: SavingField) => {
    if (f.opts) return choice(f.label, f.opts, value(f.id, f.def), (v) => onChange({ [f.id]: v }));
    const text = f.unit === 'text';
    const unit = f.units || text || !f.unit ? '' : `, ${f.unit}`;
    const picker = f.units && !pickers.has(f.units.key) ? f.units : null;
    if (picker) pickers.add(picker.key);
    return (
      <div key={f.id} className="space-y-2">
        <Field label={f.label + unit} {...(f.sub ? { hint: f.sub } : {})}>
          <Input
            inputMode={text ? 'text' : 'decimal'}
            maxLength={text ? 300 : 16}
            value={value(f.id)}
            onChange={(event) => onChange({ [f.id]: event.target.value })}
          />
        </Field>
        {picker
          ? choice(`${f.label}: unit`, picker.opts, value(picker.key, picker.opts[0]?.[0]), (v) => changeUnit(picker.key, picker.time, v))
          : null}
      </div>
    );
  };

  return (
    <div data-saving-line className="space-y-3 border border-rule-soft p-3">
      {adder ? <div className="max-w-xs">{adder}</div> : null}
      <p className="font-bold text-ink">{type.title}</p>
      <p className="text-sm text-ink-2">{type.note}</p>
      <div className="grid gap-4 sm:grid-cols-2">{type.fields.filter((f) => savingFieldShown(line, f)).map(input)}</div>
      {result ? (
        <div className="space-y-1 border-t border-rule-soft pt-2 text-sm">
          <p className="gb-data font-semibold text-ink">{result.headline}</p>
          {/* Red is a score colour (LEDGER.md rule 4): a warning is maroon ink, in words. */}
          {result.warn ? <p className="text-primary-ink">{result.warn}</p> : null}
          {result.working.map((step, i) => (
            <p key={i} className="gb-data text-ink-2">
              {step}
            </p>
          ))}
        </div>
      ) : (
        <p className="text-sm text-primary-ink">Still to fill: {missing.join(', ')}</p>
      )}
      <Button type="button" variant="danger" onClick={onRemove}>
        Remove this saving
      </Button>
    </div>
  );
}
