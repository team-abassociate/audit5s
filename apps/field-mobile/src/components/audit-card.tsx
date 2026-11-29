import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { Audit, AuditStatus, AuditType } from '@audit5s/contracts';
import { auditZoneTags } from '@audit5s/domain';
import { ZoneTags } from './audit-groups';
import { ContinueHereDialog } from './audits-elsewhere';
import { deviceLabel, useAuditsElsewhere } from '../lib/audits-elsewhere';
import { formatDate, formatPct } from '../lib/format';
import { AUDIT_STATUS_LABELS, AUDIT_STATUS_TONE, AUDIT_TYPE_LABELS, isFinished } from '../lib/labels';
import { useResumableAudits, useResumeAudit } from '../lib/resume-audit';
import { bandOf, createThemedStyles } from '../lib/theme';
import { Card, Chip, Data, Figure, Muted, Slip, SlipText } from './ui';

/**
 * One audit on a management board — the Audits tab's card, and Overview's "Auditing now".
 *
 * One component so the two cannot drift: the owner asked for Overview to read exactly as
 * Audits does. Both lists are grouped under a Unit heading (owner, 2026-11-27), so the card
 * leads with its Zone tags and the auditor: its Unit is the heading above it. `zoneNames`
 * (Zone id → name) names the tags where the screen has the Unit's Zones.
 * A finished, scored audit wears its band as the rail and its score as the figure.
 *
 * An audit this phone is running (a Coordinator's or Super Admin's own) opens back into the
 * questionnaire, not the read-only page that says it is running on their phone. One of their own
 * that another device holds (R-92) says where it is and asks to continue here, so the board needs
 * no separate slip at its top for either (owner, 2026-11-29).
 */
export function AuditCard({ audit, zoneNames }: { audit: Audit; zoneNames?: ReadonlyMap<string, string> }) {
  const styles = useStyles();
  const router = useRouter();
  const finished = isFinished(audit.status);
  const band = bandOf(audit.totals.scorePercentage);
  const here = useResumableAudits().data?.find((local) => local.id === audit.id);
  const resume = useResumeAudit();
  const away = useAuditsElsewhere().data?.find((item) => item.audit.id === audit.id);
  const [bringing, setBringing] = useState(false);
  return (
    <>
      <Card
        rail={finished && audit.scored ? band : undefined}
        accessibilityRole="button"
        onPress={() =>
          here
            ? resume.mutate(here)
            : away
              ? setBringing(true)
              : router.push({ pathname: '/manage/audit/[auditId]', params: { auditId: audit.id } })
        }
      >
        <ZoneTags tags={auditZoneTags(audit, zoneNames)} />
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={styles.title}>{audit.auditorName}</Text>
            <Muted>{AUDIT_TYPE_LABELS[audit.auditType]}</Muted>
            <Data>
              {finished && audit.completedAt
                ? `Completed ${formatDate(audit.completedAt)}`
                : audit.startedAt
                  ? `Started ${formatDate(audit.startedAt)}`
                  : 'Not started yet'}
            </Data>
            {here ? <Text style={styles.zones}>On this phone · tap to {here.status === 'PAUSED' ? 'resume' : 'continue'}</Text> : null}
            {away ? <Text style={styles.zones}>On {deviceLabel(away.device)} · tap to continue here</Text> : null}
          </View>
          <View style={styles.side}>
            <Chip tone={AUDIT_STATUS_TONE[audit.status]}>{AUDIT_STATUS_LABELS[audit.status]}</Chip>
            {finished && audit.scored ? (
              <Figure band={band} size={22}>
                {formatPct(audit.totals.scorePercentage)}
              </Figure>
            ) : null}
          </View>
        </View>
      </Card>
      {/* Beside the card, not in it: a tap in the dialog must not reach the card's own press. */}
      {away ? <ContinueHereDialog items={[away]} visible={bringing} onClose={() => setBringing(false)} /> : null}
    </>
  );
}

/**
 * The way back into the audit this phone is running, on top of a management board (Overview,
 * Audits). Read from SQLite, so it is there before the server has heard of the audit, and
 * with the radio off. An audit the board already lists (`listed`, audit ids) is left to its
 * card, which resumes it too.
 */
export function ResumeSlip({ listed = [] }: { listed?: readonly string[] }) {
  const open = useResumableAudits().data?.find((audit) => !listed.includes(audit.id));
  const resume = useResumeAudit();
  if (!open) return null;
  const paused = open.status === 'PAUSED';
  return (
    <Slip accessibilityRole="button" title="Your audit on this phone" onPress={() => resume.mutate(open)}>
      <SlipText>
        {AUDIT_TYPE_LABELS[open.auditType as AuditType]}
        {open.unitName ? ` at ${open.unitName}` : ''}, {AUDIT_STATUS_LABELS[open.status as AuditStatus].toLowerCase()}.{' '}
        {paused ? 'Tap to resume' : 'Tap to carry on'} where you stopped.
      </SlipText>
    </Slip>
  );
}

const useStyles = createThemedStyles((theme) => ({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.space.md },
  text: { flex: 1, gap: 2 },
  side: { alignItems: 'flex-end', gap: theme.space.sm },
  title: {
    fontFamily: theme.family.bold,
    fontSize: theme.font.panel,
    color: theme.color.ink,
    marginBottom: 2,
  },
  zones: { fontFamily: theme.family.bold, fontSize: theme.font.base, color: theme.color.ink },
}));
