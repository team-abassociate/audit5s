import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { KAIZEN_SAVING_TYPES, type KaizenSavingCalc, type KaizenSavingLine } from '@audit5s/contracts';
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
  type SavingResult,
} from '@audit5s/domain';
import type { KaizenStrings } from '../lib/kaizen-strings';
import { useLandOnTop } from '../lib/land-on-top';
import { createThemedStyles, useTheme } from '../lib/theme';
import { Button, Field, Icon, Label, Muted, Segmented, SelectField } from './ui';

/** Lines per Kaizen: enough for any sheet, and the working stays inside the contract's cap. */
const MAX_LINES = 10;

export interface SavingCalcResult {
  annualSaving: number;
  implementationCost: number;
  savingCalc: KaizenSavingCalc;
}

interface LineItem {
  /** Stable across removals, so a line keeps its open/closed state when one above it goes. */
  id: number;
  line: KaizenSavingLine;
  open: boolean;
}

/**
 * The savings calculator in the Benefits step (owner, 2026-11-15): the Kaizen Sheet Maker's
 * saving types and formulas (`packages/domain` kaizen-savings), one line per saving. "Use"
 * hands the form the annual saving, the cost to implement and the working to keep with the
 * Kaizen. The arithmetic is the domain's; this only edits the inputs.
 *
 * Above the button, a list of the savings added, each with a cross to remove it (owner,
 * 2026-11-29). Each line folds to its header; a table lists every saving, under "Use" while
 * the calculator is open and under the list once it is closed.
 *
 * The cost to implement is typed in each saving, below its inputs and above its working
 * (owner, 2026-11-30), optional; it comes off the first year's saving only, as it is paid once.
 */
export function SavingCalculator({
  initial,
  initialCost,
  t,
  onUse,
  onClear,
  onFold,
}: {
  initial: readonly KaizenSavingLine[] | null;
  /**
   * The Kaizen's cost to implement as saved. A calculation kept while the cost was one box for
   * the whole Kaizen holds it in no saving: it opens on the first one, so it is not lost.
   */
  initialCost: number | null;
  t: KaizenStrings['calc'];
  onUse: (result: SavingCalcResult) => void;
  /** The list lost its last saving that calculates: the Kaizen keeps no calculation. */
  onClear: () => void;
  /** Folded by "Use" or "Close", laid out and not yet painted: the form brings the list and table into view. */
  onFold?: () => void;
}) {
  const styles = useStyles();
  const theme = useTheme();
  const ids = useRef(0);
  const item = (line: KaizenSavingLine, open: boolean): LineItem => ({ id: ids.current++, line, open });
  const [open, setOpen] = useState(false);
  const wasOpen = useRef(false);
  const box = useRef<View | null>(null);
  const land = useLandOnTop();
  useLayoutEffect(() => {
    if (wasOpen.current && !open) onFold?.();
    // opened: the calculator's top lands at the top of the screen, like any topic opened
    if (!wasOpen.current && open) land(box.current, true);
    wasOpen.current = open;
  }, [open]);
  const [items, setItems] = useState<LineItem[]>(() => withCost(initial ?? [], initialCost).map((line) => item(line, false)));
  const lines = items.map((i) => i.line);
  const summary = savingSummary(lines);
  const names = lineNames(lines);

  /** Closed, a removal is kept at once (the list is what the Kaizen holds); open, it waits for "Use". */
  const remove = (id: number) => {
    const rest = items.filter((i) => i.id !== id);
    setItems(rest);
    if (open) return;
    const restLines = rest.map((i) => i.line);
    const kept = savingSummary(restLines);
    if (kept) {
      onUse({
        annualSaving: kept.annualSaving,
        implementationCost: kept.implementationCost,
        savingCalc: { lines: restLines, working: kept.working },
      });
    } else {
      setItems([]);
      onClear();
    }
  };

  /** A new saving opens to be filled; the others fold away. */
  const add = (type: KaizenSavingLine['type']) =>
    setItems((all) => [...all.map((x) => ({ ...x, open: false })), item(newSavingLine(type), true)]);
  const canAdd = items.length < MAX_LINES;
  const typeOptions = KAIZEN_SAVING_TYPES.map((type) => ({ value: type, label: SAVING_TYPES[type].label, detail: SAVING_TYPES[type].title }));

  const update = (id: number, change: (i: LineItem) => LineItem) =>
    setItems((all) => all.map((i) => (i.id === id ? change(i) : i)));

  const list = items.length ? (
    <View style={styles.tray}>
      {items.map((i, index) => (
        <View key={i.id} style={styles.pill}>
          <Text style={styles.pillText} numberOfLines={1}>
            {names[index]}
          </Text>
          <Pressable
            onPress={() => remove(i.id)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`${t.remove}: ${names[index]}`}
            style={({ pressed }) => [styles.pillX, pressed && styles.pressed]}
          >
            <Icon name="close" color={theme.color.onSecondarySoft} size={16} />
          </Pressable>
        </View>
      ))}
    </View>
  ) : null;

  /** The marked box that adds a saving; null once the list is full. */
  const adder = (onPick: (type: KaizenSavingLine['type']) => void) =>
    canAdd ? (
      <View style={styles.adder} testID="kaizen-calc-add">
        <View style={styles.adderHead}>
          <Icon name="add-circle" color={theme.color.primaryInk} size={22} />
          <Text style={styles.adderTitle}>{items.length ? t.add : t.type}</Text>
        </View>
        <SelectField label={t.addPick} placeholder={t.addPlaceholder} options={typeOptions} value={null} onChange={onPick} />
      </View>
    ) : null;

  if (!open) {
    return (
      <View ref={box} collapsable={false} style={styles.calc}>
        {/* After "Use" too, at the top: another saving is added from here, without first
            finding "Change the calculation" (owner, 2026-12-03). Picking one opens the
            calculator with it added and ready to fill. */}
        {items.length
          ? adder((type) => {
              add(type);
              setOpen(true);
            })
          : null}
        {list}
        {items.length ? <SavingTable lines={lines} names={names} t={t} total={summary} /> : null}
        <Button
          variant="secondary"
          icon="calculate"
          title={items.length ? t.edit : t.open}
          onPress={() => setOpen(true)}
          testID="kaizen-calc-open"
        />
      </View>
    );
  }

  return (
    <View ref={box} collapsable={false} style={styles.calc}>
      <Muted>{t.intro}</Muted>
      {/* At the top and marked out, so another saving is one tap away rather than at the
          bottom of every line (owner, 2026-12-01). */}
      {adder(add)}
      {list}
      {items.map((i, index) => (
        <SavingLineEditor
          key={i.id}
          line={i.line}
          open={i.open}
          t={t}
          // On the saving being filled, and on the last one: the box at the top has scrolled
          // away by then, and one Kaizen often saves in more than one way (owner, 2026-12-03).
          adder={
            canAdd && (i.open || index === items.length - 1) ? (
              <SelectField
                label={t.addPick}
                options={typeOptions}
                value={null}
                onChange={add}
                trigger={(pick) => (
                  <Button variant="secondary" compact icon="add-circle" title={t.add} onPress={pick} testID="kaizen-calc-add-another" />
                )}
              />
            ) : null
          }
          onToggle={() => update(i.id, (x) => ({ ...x, open: !x.open }))}
          onChange={(values) => update(i.id, (x) => ({ ...x, line: { ...x.line, values: { ...x.line.values, ...values } } }))}
          onRemove={() => remove(i.id)}
        />
      ))}
      {summary ? (
        <View style={styles.totals}>
          <View style={styles.total}>
            <Label>{lines.length > 1 ? t.totalOf(lines.length) : t.total}</Label>
            <Text style={styles.figure}>{formatRupees(summary.annualSaving)}</Text>
          </View>
          <View style={styles.total}>
            <Label>{t.firstYear}</Label>
            <Text style={styles.figure}>{formatRupees(summary.firstYearSaving)}</Text>
            <Muted>{t.firstYearHint}</Muted>
          </View>
          <View style={styles.total}>
            <Label>{t.laterYears}</Label>
            <Text style={styles.figure}>{formatRupees(summary.annualSaving)}</Text>
            <Muted>{t.laterYearsHint}</Muted>
          </View>
        </View>
      ) : null}
      <Button
        title={t.use}
        disabled={!summary}
        testID="kaizen-calc-use"
        onPress={() => {
          if (!summary) return;
          onUse({
            annualSaving: summary.annualSaving,
            implementationCost: summary.implementationCost,
            savingCalc: { lines, working: summary.working },
          });
          setOpen(false);
        }}
      />
      {items.length ? <SavingTable lines={lines} names={names} t={t} total={summary} /> : null}
      <Button variant="secondary" title={t.close} onPress={() => setOpen(false)} />
    </View>
  );
}

/** A cost kept for the whole Kaizen, put on its first saving when no saving holds one. */
function withCost(lines: readonly KaizenSavingLine[], cost: number | null): KaizenSavingLine[] {
  const held = lines.some((line) => Number(line.values.inv) > 0);
  if (held || !cost || !lines[0]) return [...lines];
  return [{ ...lines[0], values: { ...lines[0].values, inv: cost } }, ...lines.slice(1)];
}

/** Each line's name; a type added twice is numbered (Motion, Motion 2), so the list and table tell them apart. */
function lineNames(lines: readonly KaizenSavingLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const n = (seen.get(line.type) ?? 0) + 1;
    seen.set(line.type, n);
    const label = SAVING_TYPES[line.type].label;
    return n > 1 ? `${label} ${n}` : label;
  });
}

/** What one line adds to the yearly saving: hard and soft only, as `savingTotals` counts it. */
function lineAnnual(result: SavingResult | null): number | null {
  return result && (result.cls === 'hard' || result.cls === 'soft') ? result.year : null;
}

/**
 * Every saving in two fixed columns, then the total, the cost, the first year and the years after. The columns keep their widths whatever the numbers;
 * a name wraps inside its own column, and a figure shrinks to fit rather than wrap, so
 * nothing shifts on a narrow phone.
 */
function SavingTable({
  lines,
  names,
  t,
  total,
}: {
  lines: readonly KaizenSavingLine[];
  names: readonly string[];
  t: KaizenStrings['calc'];
  total: { annualSaving: number; implementationCost: number; firstYearSaving: number } | null;
}) {
  const styles = useStyles();
  const name = (text: string, bold = false) => (
    <View style={[styles.cell, styles.cellName]}>
      <Text style={bold ? styles.headText : styles.cellText}>{text}</Text>
    </View>
  );
  const money = (value: number | null, bold = false) => (
    <View style={[styles.cell, styles.cellFigure, styles.cellRule]}>
      <Text style={[styles.cellNumber, bold && styles.bold]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {formatRupees(value)}
      </Text>
    </View>
  );
  const head = (text: string) => (
    <View style={[styles.cell, styles.cellFigure, styles.cellRule]}>
      <Text style={[styles.headText, styles.right]}>{text}</Text>
    </View>
  );
  return (
    <View style={styles.table}>
      <View style={[styles.row, styles.headRow]}>
        {name(t.tableKaizen, true)}
        {head(t.tableAnnual)}
      </View>
      {lines.map((line, i) => (
        <View key={i} style={[styles.row, styles.rowRule]}>
          {name(names[i] ?? '')}
          {money(lineAnnual(calcSavingLine(line)))}
        </View>
      ))}
      {total ? (
        <>
          <View style={[styles.row, styles.rowRule, styles.totalRow]}>
            {name(lines.length > 1 ? t.totalOf(lines.length) : t.tableTotal, true)}
            {money(total.annualSaving, true)}
          </View>
          <View style={[styles.row, styles.rowRule]}>
            {name(t.tableCost)}
            {money(-total.implementationCost)}
          </View>
          <View style={[styles.row, styles.rowRule, styles.totalRow]}>
            {name(t.firstYear, true)}
            {money(total.firstYearSaving, true)}
          </View>
          <View style={[styles.row, styles.rowRule]}>
            {name(t.laterYears, true)}
            {money(total.annualSaving, true)}
          </View>
        </>
      ) : null}
    </View>
  );
}

function SavingLineEditor({
  line,
  open,
  t,
  adder,
  onToggle,
  onChange,
  onRemove,
}: {
  line: KaizenSavingLine;
  open: boolean;
  t: KaizenStrings['calc'];
  /** "Add another saving", just above this saving's type; null where it is not offered. */
  adder: ReactNode;
  onToggle: () => void;
  onChange: (values: KaizenSavingLine['values']) => void;
  onRemove: () => void;
}) {
  const styles = useStyles();
  const theme = useTheme();
  const type = SAVING_TYPES[line.type];
  // Opened by its header, or added and opened: its header lands at the top of the screen.
  const box = useRef<View | null>(null);
  const land = useLandOnTop();
  useLayoutEffect(() => {
    if (open) land(box.current, true);
  }, [open]);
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

  const choice = (label: string, opts: readonly SavingOption[], current: string, set: (v: string) => void) => {
    const options = opts.map(([v, l]) => ({ value: v, label: l }));
    return opts.length <= 3 ? (
      <View key={label} style={styles.choice}>
        <Label>{label}</Label>
        <Segmented options={options} value={current} onChange={set} />
      </View>
    ) : (
      <SelectField key={label} label={label} options={options} value={current} onChange={set} />
    );
  };

  const input = (f: SavingField) => {
    if (f.opts) return choice(f.label, f.opts, value(f.id, f.def), (v) => onChange({ [f.id]: v }));
    const text = f.unit === 'text';
    const unit = f.units || text || !f.unit ? '' : `, ${f.unit}`;
    const picker = f.units && !pickers.has(f.units.key) ? f.units : null;
    if (picker) pickers.add(picker.key);
    return (
      <View key={f.id}>
        <Field
          label={f.label + unit}
          value={value(f.id)}
          keyboardType={text ? 'default' : 'decimal-pad'}
          maxLength={text ? 300 : 16}
          {...(f.sub ? { hint: f.sub } : {})}
          onChangeText={(v) => onChange({ [f.id]: v })}
        />
        {picker
          ? choice(`${f.label}: unit`, picker.opts, value(picker.key, picker.opts[0]?.[0]), (v) => changeUnit(picker.key, picker.time, v))
          : null}
      </View>
    );
  };

  return (
    <View ref={box} collapsable={false} style={styles.line}>
      {adder}
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <Text style={[styles.title, styles.grow]}>{type.title}</Text>
        <Icon name={open ? 'expand-less' : 'expand-more'} color={theme.color.ink2} size={24} />
      </Pressable>
      {open ? (
        <>
          <Muted>{type.note}</Muted>
          {type.fields.filter((f) => savingFieldShown(line, f)).map(input)}
          {result ? (
            <View style={styles.result}>
              <Text style={styles.headline}>{result.headline}</Text>
              {result.warn ? <Text style={styles.warn}>{result.warn}</Text> : null}
              {result.working.map((step, i) => (
                <Text key={i} style={styles.step}>
                  {step}
                </Text>
              ))}
            </View>
          ) : (
            <Text style={styles.warn}>{`${t.missing} ${missing.join(', ')}`}</Text>
          )}
          <Button variant="danger" compact title={t.remove} onPress={onRemove} />
        </>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((theme) => ({
  calc: { gap: theme.space.md },
  adder: {
    gap: theme.space.sm,
    padding: theme.space.md,
    borderWidth: 2,
    borderColor: theme.color.primaryInk,
    borderRadius: theme.radius.panel,
    backgroundColor: theme.color.secondarySoft,
  },
  adderHead: { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm },
  adderTitle: { fontFamily: theme.family.bold, fontSize: theme.font.panel, color: theme.color.ink },
  line: {
    gap: theme.space.sm,
    padding: theme.space.md,
    borderWidth: 1,
    borderColor: theme.color.rule,
    borderRadius: theme.radius.panel,
    backgroundColor: theme.color.surface,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.space.sm },
  grow: { flex: 1 },
  pressed: { opacity: 0.7 },
  choice: { gap: theme.space.xs },
  title: { fontFamily: theme.family.bold, fontSize: theme.font.panel, color: theme.color.ink },
  result: { gap: theme.space.xs, paddingTop: theme.space.sm, borderTopWidth: 1, borderTopColor: theme.color.ruleSoft },
  headline: { fontFamily: theme.family.semibold, fontSize: theme.font.base, color: theme.color.ink, fontVariant: ['tabular-nums'] },
  step: { fontFamily: theme.family.regular, fontSize: theme.font.sm, color: theme.color.ink2, fontVariant: ['tabular-nums'] },
  // Red is a score colour (LEDGER.md rule 4): a warning is maroon ink, in words.
  warn: { fontFamily: theme.family.medium, fontSize: theme.font.sm, color: theme.color.primaryInk },
  totals: { flexDirection: 'row', gap: theme.space.md },
  total: {
    flex: 1,
    gap: theme.space.xs,
    padding: theme.space.md,
    borderRadius: theme.radius.panel,
    backgroundColor: theme.color.secondarySoft,
  },
  figure: {
    fontFamily: theme.family.semibold,
    fontSize: theme.font.heading,
    letterSpacing: -0.6,
    color: theme.color.onSecondarySoft,
    fontVariant: ['tabular-nums'],
  },
  // the list of savings added: pills in a tray, each with its own cross
  tray: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space.sm,
    padding: theme.space.sm,
    borderRadius: theme.radius.panel,
    backgroundColor: theme.color.chip,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.xs,
    maxWidth: '100%',
    paddingLeft: theme.space.md,
    paddingRight: theme.space.xs,
    paddingVertical: theme.space.xs,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.color.secondarySoft,
  },
  pillText: { flexShrink: 1, fontFamily: theme.family.semibold, fontSize: theme.font.sm, color: theme.color.onSecondarySoft },
  pillX: { padding: 2, borderRadius: theme.radius.pill },
  // the table: fixed column shares (name 40%, two figures 30% each) so nothing moves with the numbers
  table: { borderWidth: 1, borderColor: theme.color.rule, borderRadius: theme.radius.panel, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  rowRule: { borderTopWidth: 1, borderTopColor: theme.color.rule },
  headRow: { backgroundColor: theme.color.chip },
  totalRow: { backgroundColor: theme.color.secondarySoft },
  cell: { paddingHorizontal: theme.space.sm, paddingVertical: theme.space.sm, justifyContent: 'center' },
  cellName: { flex: 4 },
  cellFigure: { flex: 3, alignItems: 'flex-end' },
  cellRule: { borderLeftWidth: 1, borderLeftColor: theme.color.rule },
  headText: { fontFamily: theme.family.semibold, fontSize: theme.font.sm, color: theme.color.ink },
  right: { textAlign: 'right' },
  cellText: { fontFamily: theme.family.regular, fontSize: theme.font.sm, color: theme.color.ink },
  cellNumber: {
    fontFamily: theme.family.medium,
    fontSize: theme.font.sm,
    color: theme.color.ink,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  bold: { fontFamily: theme.family.semibold },
}));
