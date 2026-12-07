import type {
  KaizenDashboardPeriod,
  KaizenFunnelStage,
  KaizenParameter,
  KaizenStatus,
  KaizenWaste,
} from '@audit5s/contracts';
import type { IconName } from '../components/ui';
import type { AppLanguage } from './language';

/**
 * Every word the module picker and the Kaizen screens show, in English, Hindi and Marathi —
 * the same arrangement as `audit-strings.ts`. The module names stay as the plant says them:
 * "5S" is printed in Latin on every board, Kaizen is transliterated. The sheet's own tool
 * names ([5W1H], [4M], [7 QC tools]) stay in Latin in every language, as the sheet prints them.
 */

/** The sheet's text fields, as the form and the detail label them. */
export type KaizenTextField =
  | 'department'
  | 'machine'
  | 'lineArea'
  | 'implementedOn'
  | 'teamMembers'
  | 'theme'
  | 'target'
  | 'targetDate'
  | 'problem5w1h'
  | 'countermeasure'
  | 'benefits'
  | 'annualSaving'
  | 'implementationCost'
  | 'rootCause4m'
  | 'analysis7qc'
  | 'ideaBy'
  | 'implementedBy';

/** The form's twelve steps, in the prototype's order. */
export const KAIZEN_STEPS = [
  'details',
  'team',
  'theme',
  'problem',
  'countermeasure',
  'before',
  'after',
  'wastes',
  'parameters',
  'horizontal',
  'benefits',
  'people',
] as const;
export type KaizenStep = (typeof KAIZEN_STEPS)[number];

export interface KaizenStrings {
  // picker
  chooseWork: string;
  switchModule: string;
  /** 0052: tapping Kaizen without the Super Admin's grant. */
  needAccess: string;
  needAccessBody: string;
  /** The sync bar's 5S | KAIZEN switch: the 5S half (the Kaizen half is `kaizen`). */
  fiveSShort: string;
  fiveS: string;
  fiveSLine: string;
  kaizen: string;
  kaizenLine: string;
  auditsInProgress: (count: number) => string;
  nonconformitiesOwed: (count: number) => string;
  sentBack: (count: number) => string;
  drafts: (count: number) => string;
  awaitingReview: (count: number) => string;
  nothingWaiting: string;
  open: (module: string) => string;

  // the card and the detail
  status: Record<KaizenStatus, string>;
  numberOnSync: string;
  before: string;
  after: string;
  none: string;
  photoOnline: string;
  fixAndResubmit: string;
  perYear: string;
  coordinator: string;
  editResubmit: string;
  continueDraft: string;
  /** R-94: take a submitted Kaizen back to edit it; `left` is how many edits remain. */
  reopen: (left: number) => string;
  reopenHint: string;
  reopenApprovedHint: string;
  reopenUsed: string;
  notOnPhone: string;
  keep: string;
  close: string;
  openPhoto: (kind: 'BEFORE' | 'AFTER') => string;
  yes: string;
  no: string;

  // tabs and lists
  overview: string;
  newKaizen: string;
  history: string;
  last30Days: string;
  submitted: string;
  approved: string;
  pending: string;
  returned: string;
  newButton: string;
  now: string;
  waiting: string;
  needsFix: string;
  byYou: string;
  byCoordinator: string;
  forReview: string;
  sentBackToYou: string;
  needsFixSection: string;
  draftsSection: string;
  awaitingSection: string;
  approvedSection: string;
  noneApproved: string;
  historyEmpty: string;
  kaizenCount: (count: number) => string;
  firstKaizenTitle: string;
  firstKaizenDetail: string;
  submittedTitle: string;
  resubmittedTitle: string;
  /** New Kaizen with drafts on the phone: carry one on, or start a new one. */
  draftChoiceTitle: (count: number) => string;
  draftFrom: (date: string, title: string) => string;
  untitled: string;
  startNew: string;
  deleteDraft: string;
  deleteDraftQuestion: string;

  // the form
  step: Record<KaizenStep, string>;
  field: Record<KaizenTextField, string>;
  /** Under a box: what to write, in the leader's words. An error replaces it. */
  hint: Partial<Record<KaizenTextField, string>>;
  /** Under an optional date picked from the calendar: empties it. */
  clearDate: string;
  /** Under the two rupee boxes once the calculator fills them: why they cannot be typed in. */
  fromCalculator: string;
  beforeHint: string;
  afterHint: string;
  zone: string;
  /** The form's two either-or filing boxes (R-88). */
  zoneOptional: string;
  noZoneChoice: string;
  zoneOrDepartment: string;
  zoneOrDepartmentError: string;
  waste: Record<KaizenWaste, string>;
  parameter: Record<KaizenParameter, string>;
  horizontalQuestion: string;
  required: string;
  optional: string;
  done: string;
  next: string;
  submit: string;
  resubmit: string;
  takePhoto: string;
  retakePhoto: string;
  fromGallery: string;
  removePhoto: string;
  /** The photo editor. */
  editPhoto: string;
  highlight: string;
  erase: string;
  eraseHint: string;
  eraseNothing: string;
  crop: string;
  applyCrop: string;
  rotate: string;
  undo: string;
  usePhoto: string;
  cancelPhoto: string;
  markerYellow: string;
  markerRed: string;
  editFailed: string;
  removePhotoQuestion: (kind: 'BEFORE' | 'AFTER') => string;
  cameraPrompt: (kind: 'BEFORE' | 'AFTER') => string;
  requiredError: string;
  /** The refused Submit, naming every empty box: "3 required items are empty: …". */
  missingBanner: (count: number, list: string) => string;
  progress: (done: number, total: number) => string;
  requiredLeft: (count: number) => string;
  readyToSubmit: string;
  savedAsYouGo: string;
  noZone: string;
  unit: string;
  chooseFiling: string;
  noUnits: string;
  newUnit: string;
  newPerson: string;
  badSaving: string;
  /** The phone could not save the Kaizen to its own storage. */
  notSaved: string;
  /** The savings calculator in the Benefits step. Its saving types and inputs are English (domain). */
  calc: {
    open: string;
    edit: string;
    intro: string;
    type: string;
    add: string;
    remove: string;
    /** The picker's own label, inside the highlighted "add a saving" box. */
    addPick: string;
    addPlaceholder: string;
    missing: string;
    total: string;
    /** The total once a Kaizen has more than one saving, so it reads as their sum. */
    totalOf: (count: number) => string;
    cost: string;
    use: string;
    close: string;
    working: string;
    tableKaizen: string;
    tableAnnual: string;
    tableCost: string;
    tableTotal: string;
    firstYear: string;
    firstYearHint: string;
    laterYears: string;
    laterYearsHint: string;
  };
  submittedNote: string;

  // the Coordinator (step 6)
  kaizens: string;
  myUnit: string;
  profile: string;
  analysis: string;
  all: string;
  period: Record<KaizenDashboardPeriod, string>;
  atAGlance: string;
  rejectionRatio: string;
  acceptanceRatio: string;
  funnelTitle: string;
  funnelStage: Record<KaizenFunnelStage, string>;
  ofSubmitted: (pct: string) => string;
  trendPrefix: string;
  trendSubmission: string;
  trendCompletion: string;
  trendSuffix: string;
  topTitle: string;
  noDepartment: string;
  noData: string;
  department: string;
  total: string;
  approvedSaving: string;
  reviewWaiting: (count: number) => string;
  top3Section: string;
  top3Empty: string;
  queueEmpty: string;
  needsConnection: string;
  listNeedsConnection: string;
  kaizenNeedsConnection: string;
  reviewTitle: string;
  decision: Record<'APPROVED' | 'SENT_BACK' | 'REJECTED', string>;
  comment: string;
  reason: string;
  reasonRequired: string;
  /** The confirm button: the action's own name (S6). */
  confirm: Record<'APPROVED' | 'SENT_BACK' | 'REJECTED', string>;
  /** The slip after a review: what happened, then what is next. */
  reviewed: (decision: 'APPROVED' | 'SENT_BACK' | 'REJECTED', kaizenNo: string, author: string) => string;
  moreWaiting: (count: number) => string;
  switchHint: string;
  exportPdf: string;
  exporting: string;
  exportFailed: string;
  by: (name: string) => string;

  // follow-through (R-69)
  /** On a card waiting for review: "Waiting 9 days" (0 is "since today"). */
  waitingDays: (days: number) => string;
  /** The slip's second line: how long the oldest has waited. */
  oldestWaiting: (days: number) => string;
  checkDue: (dayMark: number) => string;
  checksSection: string;
  checksEmpty: string;
  sustainTitle: string;
  sustainResult: (dayMark: number, inPlace: boolean) => string;
  sustainNext: (dayMark: number, date: string) => string;
  sustainAllDone: string;
  sustainDueSince: (dayMark: number, date: string) => string;
  sustainAsk: (dayMark: number) => string;
  inPlace: string;
  notInPlace: string;
  sustainNote: string;
  sustainFound: string;
  sustainFoundRequired: string;
  recordCheck: (dayMark: number) => string;
  peopleTitle: string;
  participation: string;
  leadersTakingPart: string;
  avgDaysToDecision: string;
  longestWait: string;
  days: (value: string) => string;
  topContributors: string;
  sustainCardTitle: string;
}

const EN: KaizenStrings = {
  chooseWork: 'Choose work',
  switchModule: 'Switch module',
  needAccess: 'You need access to this feature',
  needAccessBody: 'Ask your Super Admin or Coordinator to give you access to Kaizen.',
  fiveSShort: '5S',
  fiveS: '5S Audit',
  fiveSLine: 'Audit your zone, close nonconformities',
  kaizen: 'Kaizen',
  kaizenLine: 'Record an improvement, before and after',
  auditsInProgress: (n) => (n === 1 ? 'audit in progress' : 'audits in progress'),
  nonconformitiesOwed: (n) => `${n} ${n === 1 ? 'nonconformity' : 'nonconformities'} owed`,
  sentBack: (n) => (n === 1 ? 'Kaizen sent back to you' : 'Kaizens sent back to you'),
  drafts: (n) => `${n} ${n === 1 ? 'draft' : 'drafts'} not submitted`,
  awaitingReview: () => 'waiting for your review',
  nothingWaiting: 'Nothing waiting on you',
  open: (module) => `Open ${module}`,

  status: { DRAFT: 'Draft', SUBMITTED: 'Waiting', APPROVED: 'Approved', SENT_BACK: 'Sent back', REJECTED: 'Rejected' },
  numberOnSync: 'Not sent yet',
  before: 'Before',
  after: 'After',
  none: 'none',
  photoOnline: "Photo loads when you're online",
  fixAndResubmit: 'Fix and resubmit',
  perYear: 'a year',
  coordinator: 'Coordinator',
  editResubmit: 'Edit & resubmit',
  continueDraft: 'Continue draft',
  reopen: (left) => `Edit Kaizen (${left} ${left === 1 ? 'edit' : 'edits'} left)`,
  reopenHint: 'Found a mistake? Edit it and submit again. Your Coordinator sees it once you resubmit.',
  reopenApprovedHint: 'Found a mistake? Edit it and submit again. It is approved already: after you resubmit, it goes back to your Coordinator to approve again.',
  reopenUsed: 'This Kaizen has been edited twice after submitting, so it cannot be edited again.',
  notOnPhone: 'This Kaizen is not on this phone.',
  keep: 'Keep',
  close: 'Close',
  openPhoto: (kind) => (kind === 'BEFORE' ? 'Open the before photo' : 'Open the after photo'),
  yes: 'Yes',
  no: 'No',

  overview: 'Overview',
  newKaizen: 'New Kaizen',
  history: 'History',
  last30Days: 'Last 30 days',
  submitted: 'Submitted',
  approved: 'Approved',
  pending: 'Waiting',
  returned: 'Returned',
  newButton: 'New Kaizen',
  now: 'Now',
  waiting: 'Waiting',
  needsFix: 'Needs your fix',
  byYou: 'by you',
  byCoordinator: 'by your Coordinator',
  forReview: 'with your Coordinator',
  sentBackToYou: 'sent back to you',
  needsFixSection: 'Needs your fix',
  draftsSection: 'Drafts',
  awaitingSection: 'Waiting for review',
  approvedSection: 'Approved · last 30 days',
  noneApproved: 'No approved Kaizens in the last 30 days.',
  historyEmpty: 'No Kaizens yet. Record your first from New Kaizen.',
  kaizenCount: (n) => `${n} ${n === 1 ? 'Kaizen' : 'Kaizens'}`,
  firstKaizenTitle: 'Record your first Kaizen',
  firstKaizenDetail: 'One improvement: the problem, what you changed, and photos before and after. Your Coordinator reviews it.',
  submittedTitle: 'Kaizen submitted',
  resubmittedTitle: 'Kaizen resubmitted',
  draftChoiceTitle: (n) => (n === 1 ? 'You have a draft' : `You have ${n} drafts`),
  draftFrom: (date, title) => `Draft from ${date}: ${title}`,
  untitled: 'untitled',
  startNew: 'Start a new one',
  deleteDraft: 'Delete draft',
  deleteDraftQuestion: 'Delete this draft? It is removed from this phone and from your Drafts. This cannot be undone.',

  step: {
    details: 'Kaizen details',
    team: 'Team members',
    theme: 'Kaizen theme',
    problem: 'Problem',
    countermeasure: 'Countermeasure',
    before: 'Before countermeasure',
    after: 'After countermeasure',
    wastes: 'Waste attacked',
    parameters: 'Parameters',
    horizontal: 'Use on other machines?',
    benefits: 'Benefits / saving',
    people: 'Root cause & people',
  },
  field: {
    department: 'Department',
    machine: 'Machine',
    lineArea: 'Line / area',
    implementedOn: 'Date of implementation',
    teamMembers: 'Team members',
    theme: 'Theme',
    target: 'Target (optional)',
    targetDate: 'Target date (optional)',
    problem5w1h: 'Problem [5W1H]',
    countermeasure: 'Countermeasure',
    benefits: 'Benefits, results and saving calculation',
    annualSaving: 'Annual cost saving, ₹',
    implementationCost: 'Cost to implement, ₹',
    rootCause4m: 'Root cause [4M]',
    analysis7qc: 'Analysis [7 QC tools] (optional)',
    ideaBy: 'Idea given by',
    implementedBy: 'Implemented by',
  },
  clearDate: 'Clear date',
  fromCalculator: 'From the calculator. Change the calculation to change it.',
  hint: {
    department: 'Choose a Zone, type a department, or both.',
    teamMembers: 'Names, separated by commas',
    theme: 'One line: what you improved. e.g. Quick-release clamps on the P-04 die',
    problem5w1h: 'What, where, when, who, which and how. e.g. Die change on P-04 takes 40 min because…',
    rootCause4m: 'Man, machine, method or material: which one caused it, and why?',
    analysis7qc: 'Optional. e.g. Pareto chart, fishbone, check sheet',
    benefits: 'What changed, in numbers if you have them. e.g. Changeover 40 → 12 min',
    implementationCost: 'What it cost to put in. Enter 0 if it cost nothing.',
  },
  beforeHint: 'Optional. Take one now or pick one from the gallery: an earlier photo is fine if the problem was already fixed.',
  afterHint: 'Optional. The same view as the before photo, after the fix. Take one now or pick one from the gallery.',
  zone: 'Zone',
  zoneOptional: 'Zone',
  noZoneChoice: 'No zone',
  zoneOrDepartment: 'Zone or department',
  zoneOrDepartmentError: 'Choose a Zone or type a department.',
  waste: {
    DEFECTS: 'Defects',
    OVERPRODUCTION: 'Overproduction',
    WAITING_TIME: 'Waiting time',
    NON_UTILIZED_TALENT: 'Non-utilized talent',
    TRANSPORTATION: 'Transportation',
    INVENTORY: 'Inventory',
    MOTION: 'Motion',
    EXTRA_PROCESSING: 'Extra-processing',
  },
  parameter: {
    PRODUCTIVITY: 'Productivity',
    QUALITY: 'Quality',
    COST: 'Cost',
    DELIVERY: 'Delivery',
    SAFETY: 'Safety',
    MORALE: 'Morale',
  },
  horizontalQuestion: 'Can this be deployed on other machines or lines?',
  required: 'Required',
  optional: 'Optional',
  done: '✓ Done',
  next: 'Next',
  submit: 'Submit Kaizen',
  resubmit: 'Resubmit Kaizen',
  takePhoto: 'Take photo',
  retakePhoto: 'Retake photo',
  fromGallery: 'From gallery',
  removePhoto: 'Remove photo',
  editPhoto: 'Edit photo',
  highlight: 'Highlight',
  erase: 'Erase',
  eraseHint: 'Tap a mark to remove it.',
  eraseNothing: 'No marks to remove. Marks kept before this update are part of the photo: retake it to start clean.',
  crop: 'Crop',
  applyCrop: 'Apply crop',
  rotate: 'Rotate',
  undo: 'Undo',
  usePhoto: 'Use photo',
  cancelPhoto: 'Cancel',
  markerYellow: 'Yellow highlighter',
  markerRed: 'Red pen',
  editFailed: 'The photo could not be changed. Try again.',
  removePhotoQuestion: (kind) =>
    kind === 'BEFORE'
      ? 'Remove the before photo? If the problem is already fixed, it cannot be photographed again.'
      : 'Remove the after photo?',
  cameraPrompt: (kind) => (kind === 'BEFORE' ? 'Photograph the condition before' : 'Photograph the condition after'),
  requiredError: 'Fill this in.',
  missingBanner: (n, list) => `${n} required ${n === 1 ? 'item is' : 'items are'} empty: ${list}.`,
  progress: (done, total) => `${done} of ${total}`,
  requiredLeft: (n) => `${n} required left`,
  readyToSubmit: 'Ready to submit',
  savedAsYouGo: 'Each field is saved on this phone as you go, and sent when there is signal.',
  noZone: 'Your Unit is not on this phone yet. Sync, or ask your Coordinator.',
  unit: 'Unit',
  chooseFiling: 'Which Unit is this Kaizen for?',
  noUnits: 'No Units yet. Add one first.',
  newUnit: 'New Unit',
  newPerson: 'New person',
  badSaving: 'Enter the saving in rupees, digits only.',
  notSaved: 'This phone could not save the Kaizen. Try again; if it keeps failing, send a screenshot of this message to your Coordinator.',
  calc: {
    open: 'Calculate the saving',
    edit: 'Change the calculation',
    intro: 'Pick what the Kaizen saved and fill in the numbers. The working is kept with the Kaizen, so the reviewer can see it.',
    type: 'What did it save?',
    add: 'Add another saving',
    remove: 'Remove this saving',
    addPick: 'Type of saving',
    addPlaceholder: 'Tap to choose: manpower, material, defects…',
    missing: 'Still to fill:',
    total: 'Total annual saving',
    totalOf: (count) => `Total of ${count} savings, per year`,
    cost: 'Cost of implementation, ₹ (one-time)',
    use: 'Use this saving',
    close: 'Close',
    working: 'How the saving was worked out',
    tableKaizen: 'Kaizen',
    tableAnnual: 'Annual Saving',
    tableCost: 'Cost of implementation',
    tableTotal: 'Total annual saving',
    firstYear: 'Saving in the first year',
    firstYearHint: 'Annual saving − cost of implementation',
    laterYears: 'Saving from the second year on',
    laterYearsHint: 'The annual saving: the cost is paid only once',
  },
  submittedNote: 'Submitted. It reaches your Coordinator when there is signal.',

  kaizens: 'Kaizens',
  myUnit: 'My Unit',
  profile: 'Profile',
  analysis: 'Analysis',
  all: 'All',
  period: { overall: 'Overall', year: 'Year', month: 'Month' },
  atAGlance: 'Kaizen at a glance',
  rejectionRatio: 'Rejection ratio',
  acceptanceRatio: 'Acceptance ratio',
  funnelTitle: 'Kaizen funnel',
  funnelStage: { SUBMITTED: 'Submitted', REVIEWED: 'Reviewed', APPROVED: 'Approved', APPROVED_WITH_SAVING: 'Approved with a saving' },
  ofSubmitted: (pct) => `${pct} of submitted`,
  trendPrefix: 'Kaizen',
  trendSubmission: 'Submission',
  trendCompletion: 'Completion',
  trendSuffix: 'trend',
  topTitle: 'Top 5 trend – Departments',
  noDepartment: 'No department',
  noData: 'No Kaizens submitted yet.',
  department: 'Department',
  total: 'Total',
  approvedSaving: 'Approved saving',
  reviewWaiting: (n) => `${n} ${n === 1 ? 'Kaizen waits' : 'Kaizens wait'} for your review`,
  top3Section: 'Top 3 approved by saving · last 30 days',
  top3Empty: 'No approved Kaizens in the last 30 days. Top 3 ranks them by annual saving.',
  queueEmpty: 'Nothing waiting for review.',
  needsConnection: 'These figures need a connection. Pull down to try again.',
  listNeedsConnection: 'This list needs a connection. Pull down to try again.',
  kaizenNeedsConnection: 'This Kaizen needs a connection to open.',
  reviewTitle: 'Review',
  decision: { APPROVED: 'Approve', SENT_BACK: 'Send back', REJECTED: 'Reject' },
  comment: 'Comment (optional)',
  reason: 'Reason (required)',
  reasonRequired: 'A reason is required to send back or reject a Kaizen.',
  confirm: { APPROVED: 'Approve Kaizen', SENT_BACK: 'Send back', REJECTED: 'Reject Kaizen' },
  reviewed: (decision, no, author) =>
    decision === 'APPROVED' ? `Approved ${no}` : decision === 'SENT_BACK' ? `Sent back ${no} to ${author}` : `Rejected ${no}`,
  moreWaiting: (n) => (n === 0 ? 'Nothing else is waiting for review.' : `${n} more waiting for review.`),
  switchHint: 'Switch any time with 5S | KAIZEN at the top of the screen.',
  exportPdf: 'Download Kaizen Sheet (PDF)',
  exporting: 'Preparing the PDF…',
  exportFailed: 'The PDF could not be made. Try again.',
  by: (name) => `By ${name}`,

  waitingDays: (d) => (d === 0 ? 'Waiting since today' : `Waiting ${d} ${d === 1 ? 'day' : 'days'}`),
  oldestWaiting: (d) => (d === 0 ? 'The oldest came in today.' : `The oldest has waited ${d} ${d === 1 ? 'day' : 'days'}.`),
  checkDue: (m) => `${m}-day check due`,
  checksSection: 'Checks due · still in place?',
  checksEmpty: 'No checks due. Approved Kaizens come back here at 30, 60 and 90 days.',
  sustainTitle: 'Still in place? · 30, 60, 90 days',
  sustainResult: (m, ok) => `${m}-day check: ${ok ? 'still in place' : 'not in place'}`,
  sustainNext: (m, date) => `Next: the ${m}-day check, on ${date}.`,
  sustainAllDone: 'Every check is done.',
  sustainDueSince: (m, date) => `The ${m}-day check has been due since ${date}.`,
  sustainAsk: (m) => `The ${m}-day check is due. Look at the Zone: is the improvement still in place?`,
  inPlace: 'Still in place',
  notInPlace: 'Not in place',
  sustainNote: 'Note (optional)',
  sustainFound: 'What did you find? (required)',
  sustainFoundRequired: 'Say what you found when it is not in place.',
  recordCheck: (m) => `Record the ${m}-day check`,
  peopleTitle: 'People',
  participation: 'Participation',
  leadersTakingPart: 'Zone Leaders taking part',
  avgDaysToDecision: 'Avg. days to a decision',
  longestWait: 'Longest wait now',
  days: (v) => `${v} d`,
  topContributors: 'Top contributors',
  sustainCardTitle: 'Still in place?',
};

const HI: KaizenStrings = {
  chooseWork: 'काम चुनें',
  switchModule: 'मॉड्यूल बदलें',
  needAccess: 'इस सुविधा के लिए आपको अनुमति चाहिए',
  needAccessBody: 'Kaizen की अनुमति के लिए अपने Super Admin या Coordinator से कहें।',
  fiveSShort: '5S',
  fiveS: '5S ऑडिट',
  fiveSLine: 'अपने ज़ोन का ऑडिट करें, कमियाँ दूर करें',
  kaizen: 'काइज़ेन',
  kaizenLine: 'सुधार दर्ज करें, पहले और बाद में',
  auditsInProgress: (n) => (n === 1 ? 'ऑडिट चल रहा है' : 'ऑडिट चल रहे हैं'),
  nonconformitiesOwed: (n) => `${n} कमियाँ बाकी`,
  sentBack: () => 'काइज़ेन आपको वापस भेजे गए',
  drafts: (n) => `${n} मसौदे जमा नहीं हुए`,
  awaitingReview: () => 'आपकी समीक्षा की प्रतीक्षा',
  nothingWaiting: 'आपके लिए कुछ बाकी नहीं',
  open: (module) => `${module} खोलें`,

  status: { DRAFT: 'मसौदा', SUBMITTED: 'प्रतीक्षा', APPROVED: 'स्वीकृत', SENT_BACK: 'वापस भेजा', REJECTED: 'अस्वीकृत' },
  numberOnSync: 'अभी भेजा नहीं',
  before: 'पहले',
  after: 'बाद में',
  none: 'नहीं',
  photoOnline: 'ऑनलाइन होने पर फ़ोटो दिखेगी',
  fixAndResubmit: 'सुधारें और फिर से जमा करें',
  perYear: 'प्रति वर्ष',
  coordinator: 'कोऑर्डिनेटर',
  editResubmit: 'सुधारें और फिर से जमा करें',
  continueDraft: 'मसौदा जारी रखें',
  reopen: (left) => `काइज़ेन बदलें (${left} बार बाकी)`,
  reopenHint: 'कोई गलती मिली? उसे सुधारें और फिर से जमा करें। दोबारा जमा करने पर कोऑर्डिनेटर इसे देखेंगे।',
  reopenApprovedHint: 'कोई गलती मिली? उसे सुधारें और फिर से जमा करें। यह मंज़ूर हो चुका है: दोबारा जमा करने पर यह फिर से मंज़ूरी के लिए कोऑर्डिनेटर के पास जाएगा।',
  reopenUsed: 'यह काइज़ेन जमा करने के बाद दो बार बदला जा चुका है, अब इसे और नहीं बदला जा सकता।',
  notOnPhone: 'यह काइज़ेन इस फ़ोन पर नहीं है।',
  keep: 'रहने दें',
  close: 'बंद करें',
  openPhoto: (kind) => (kind === 'BEFORE' ? 'पहले वाली फ़ोटो खोलें' : 'बाद वाली फ़ोटो खोलें'),
  yes: 'हाँ',
  no: 'नहीं',

  overview: 'सारांश',
  newKaizen: 'नया काइज़ेन',
  history: 'इतिहास',
  last30Days: 'पिछले 30 दिन',
  submitted: 'जमा',
  approved: 'स्वीकृत',
  pending: 'प्रतीक्षा',
  returned: 'लौटाए गए',
  newButton: 'नया काइज़ेन',
  now: 'अभी',
  waiting: 'प्रतीक्षा',
  needsFix: 'आपका सुधार बाकी',
  byYou: 'आपने',
  byCoordinator: 'कोऑर्डिनेटर ने',
  forReview: 'कोऑर्डिनेटर के पास',
  sentBackToYou: 'आपको वापस भेजे',
  needsFixSection: 'आपका सुधार बाकी',
  draftsSection: 'मसौदे',
  awaitingSection: 'समीक्षा की प्रतीक्षा',
  approvedSection: 'स्वीकृत · पिछले 30 दिन',
  noneApproved: 'पिछले 30 दिनों में कोई काइज़ेन स्वीकृत नहीं हुआ।',
  historyEmpty: 'अभी कोई काइज़ेन नहीं। नया काइज़ेन से पहला दर्ज करें।',
  kaizenCount: (n) => `${n} काइज़ेन`,
  firstKaizenTitle: 'अपना पहला काइज़ेन दर्ज करें',
  firstKaizenDetail: 'एक सुधार: समस्या, आपने क्या बदला, और पहले व बाद की फ़ोटो। आपके कोऑर्डिनेटर इसकी समीक्षा करेंगे।',
  submittedTitle: 'काइज़ेन जमा हुआ',
  resubmittedTitle: 'काइज़ेन फिर से जमा हुआ',
  draftChoiceTitle: (n) => (n === 1 ? 'आपका एक मसौदा बाकी है' : `आपके ${n} मसौदे बाकी हैं`),
  draftFrom: (date, title) => `${date} का मसौदा: ${title}`,
  untitled: 'बिना शीर्षक',
  startNew: 'नया शुरू करें',
  deleteDraft: 'मसौदा हटाएँ',
  deleteDraftQuestion: 'यह मसौदा हटाएँ? यह इस फ़ोन से और आपके मसौदों से हट जाएगा। इसे वापस नहीं लाया जा सकता।',

  step: {
    details: 'काइज़ेन विवरण',
    team: 'टीम सदस्य',
    theme: 'काइज़ेन विषय',
    problem: 'समस्या',
    countermeasure: 'उपाय',
    before: 'उपाय से पहले',
    after: 'उपाय के बाद',
    wastes: 'कौन-सी बर्बादी घटी',
    parameters: 'मापदंड',
    horizontal: 'दूसरी मशीनों पर लागू करें?',
    benefits: 'लाभ / बचत',
    people: 'मूल कारण और लोग',
  },
  field: {
    department: 'विभाग',
    machine: 'मशीन',
    lineArea: 'लाइन / क्षेत्र',
    implementedOn: 'लागू करने की तारीख',
    teamMembers: 'टीम सदस्य',
    theme: 'विषय',
    target: 'लक्ष्य (वैकल्पिक)',
    targetDate: 'लक्ष्य तारीख (वैकल्पिक)',
    problem5w1h: 'समस्या [5W1H]',
    countermeasure: 'उपाय',
    benefits: 'लाभ, परिणाम और बचत की गणना',
    annualSaving: 'वार्षिक बचत, ₹',
    implementationCost: 'लागू करने की लागत, ₹',
    rootCause4m: 'मूल कारण [4M]',
    analysis7qc: 'विश्लेषण [7 QC tools] (वैकल्पिक)',
    ideaBy: 'विचार किसका था',
    implementedBy: 'किसने लागू किया',
  },
  clearDate: 'तारीख हटाएँ',
  fromCalculator: 'कैलकुलेटर से। इसे बदलने के लिए गणना बदलें।',
  hint: {
    department: 'ज़ोन चुनें, विभाग लिखें, या दोनों।',
    teamMembers: 'नाम, अल्पविराम से अलग',
    theme: 'एक पंक्ति: आपने क्या सुधारा। जैसे P-04 डाई पर क्विक-रिलीज़ क्लैंप',
    problem5w1h: 'क्या, कहाँ, कब, कौन, कौन-सा और कैसे। जैसे P-04 पर डाई बदलने में 40 मिनट लगते हैं क्योंकि…',
    rootCause4m: 'मैन, मशीन, मेथड या मटीरियल: किससे हुआ, और क्यों?',
    analysis7qc: 'वैकल्पिक। जैसे पैरेटो चार्ट, फ़िशबोन, चेक शीट',
    benefits: 'क्या बदला, हो सके तो अंकों में। जैसे चेंजओवर 40 → 12 मिनट',
    implementationCost: 'इसे लागू करने में कितना खर्च हुआ। कोई खर्च नहीं हुआ तो 0 लिखें।',
  },
  beforeHint: 'वैकल्पिक। अभी फ़ोटो लें या गैलरी से चुनें: समस्या पहले ही ठीक हो गई हो तो पुरानी फ़ोटो भी चलेगी।',
  afterHint: 'वैकल्पिक। सुधार के बाद वही दृश्य। अभी फ़ोटो लें या गैलरी से चुनें।',
  zone: 'ज़ोन',
  zoneOptional: 'ज़ोन',
  noZoneChoice: 'कोई ज़ोन नहीं',
  zoneOrDepartment: 'ज़ोन या विभाग',
  zoneOrDepartmentError: 'ज़ोन चुनें या विभाग लिखें।',
  waste: {
    DEFECTS: 'दोष',
    OVERPRODUCTION: 'अधिक उत्पादन',
    WAITING_TIME: 'प्रतीक्षा समय',
    NON_UTILIZED_TALENT: 'अप्रयुक्त प्रतिभा',
    TRANSPORTATION: 'परिवहन',
    INVENTORY: 'इन्वेंटरी',
    MOTION: 'गति',
    EXTRA_PROCESSING: 'अतिरिक्त प्रक्रिया',
  },
  parameter: {
    PRODUCTIVITY: 'उत्पादकता',
    QUALITY: 'गुणवत्ता',
    COST: 'लागत',
    DELIVERY: 'डिलीवरी',
    SAFETY: 'सुरक्षा',
    MORALE: 'मनोबल',
  },
  horizontalQuestion: 'क्या इसे दूसरी मशीनों या लाइनों पर लागू किया जा सकता है?',
  required: 'आवश्यक',
  optional: 'वैकल्पिक',
  done: '✓ पूरा',
  next: 'आगे',
  submit: 'काइज़ेन जमा करें',
  resubmit: 'फिर से जमा करें',
  takePhoto: 'फ़ोटो लें',
  retakePhoto: 'फिर से फ़ोटो लें',
  fromGallery: 'गैलरी से',
  removePhoto: 'फ़ोटो हटाएँ',
  editPhoto: 'फ़ोटो संपादित करें',
  highlight: 'हाइलाइट',
  erase: 'मिटाएँ',
  eraseHint: 'निशान हटाने के लिए उस पर टैप करें।',
  eraseNothing: 'हटाने के लिए कोई निशान नहीं। इस अपडेट से पहले रखे गए निशान फ़ोटो का हिस्सा हैं: साफ़ शुरुआत के लिए फ़ोटो दोबारा लें।',
  crop: 'क्रॉप',
  applyCrop: 'क्रॉप लागू करें',
  rotate: 'घुमाएँ',
  undo: 'पहले जैसा करें',
  usePhoto: 'यह फ़ोटो रखें',
  cancelPhoto: 'रद्द करें',
  markerYellow: 'पीला हाइलाइटर',
  markerRed: 'लाल पेन',
  editFailed: 'फ़ोटो नहीं बदली जा सकी। फिर से कोशिश करें।',
  removePhotoQuestion: (kind) =>
    kind === 'BEFORE'
      ? 'पहले वाली फ़ोटो हटाएँ? समस्या ठीक हो चुकी है तो इसकी फ़ोटो दोबारा नहीं ली जा सकती।'
      : 'बाद वाली फ़ोटो हटाएँ?',
  cameraPrompt: (kind) => (kind === 'BEFORE' ? 'उपाय से पहले की स्थिति की फ़ोटो लें' : 'उपाय के बाद की स्थिति की फ़ोटो लें'),
  requiredError: 'इसे भरें।',
  missingBanner: (n, list) => `${n} आवश्यक जानकारी बाकी: ${list}।`,
  progress: (done, total) => `${total} में से ${done}`,
  requiredLeft: (n) => `${n} आवश्यक बाकी`,
  readyToSubmit: 'जमा करने के लिए तैयार',
  savedAsYouGo: 'हर जानकारी इसी फ़ोन पर तुरंत सहेजी जाती है और सिग्नल मिलने पर भेजी जाती है।',
  noZone: 'आपकी यूनिट अभी इस फ़ोन पर नहीं है। सिंक करें, या कोऑर्डिनेटर से पूछें।',
  unit: 'यूनिट',
  chooseFiling: 'यह काइज़ेन किस यूनिट के लिए है?',
  noUnits: 'अभी कोई यूनिट नहीं। पहले एक जोड़ें।',
  newUnit: 'नई यूनिट',
  newPerson: 'नया व्यक्ति',
  badSaving: 'बचत रुपयों में लिखें, केवल अंक।',
  notSaved: 'यह फ़ोन काइज़ेन सहेज नहीं सका। फिर से कोशिश करें; बार-बार ऐसा हो तो इस संदेश का स्क्रीनशॉट अपने कोऑर्डिनेटर को भेजें।',
  calc: {
    open: 'बचत की गणना करें',
    edit: 'गणना बदलें',
    intro: 'काइज़ेन से क्या बचा, वह चुनें और अंक भरें। गणना काइज़ेन के साथ रखी जाती है, ताकि समीक्षक उसे देख सकें।',
    type: 'किस चीज़ की बचत हुई?',
    add: 'एक और बचत जोड़ें',
    remove: 'यह बचत हटाएँ',
    addPick: 'बचत का प्रकार',
    addPlaceholder: 'चुनने के लिए टैप करें: मैनपावर, मटीरियल, दोष…',
    missing: 'अभी भरना है:',
    total: 'कुल वार्षिक बचत',
    totalOf: (count) => `${count} बचतों का कुल, प्रति वर्ष`,
    cost: 'लागू करने की लागत, ₹ (एक बार)',
    use: 'यह बचत लें',
    close: 'बंद करें',
    working: 'बचत की गणना कैसे हुई',
    tableKaizen: 'काइज़ेन',
    tableAnnual: 'वार्षिक बचत',
    tableCost: 'लागू करने की लागत',
    tableTotal: 'कुल वार्षिक बचत',
    firstYear: 'पहले साल की बचत',
    firstYearHint: 'वार्षिक बचत − लागू करने की लागत',
    laterYears: 'दूसरे साल से बचत',
    laterYearsHint: 'वार्षिक बचत: लागत सिर्फ़ एक बार लगती है',
  },
  submittedNote: 'जमा हो गया। सिग्नल मिलने पर यह आपके कोऑर्डिनेटर तक पहुँचेगा।',

  kaizens: 'काइज़ेन',
  myUnit: 'मेरी यूनिट',
  profile: 'प्रोफ़ाइल',
  analysis: 'विश्लेषण',
  all: 'सभी',
  period: { overall: 'कुल', year: 'वर्ष', month: 'महीना' },
  atAGlance: 'काइज़ेन एक नज़र में',
  rejectionRatio: 'अस्वीकृति अनुपात',
  acceptanceRatio: 'स्वीकृति अनुपात',
  funnelTitle: 'काइज़ेन फ़नल',
  funnelStage: { SUBMITTED: 'जमा', REVIEWED: 'समीक्षित', APPROVED: 'स्वीकृत', APPROVED_WITH_SAVING: 'बचत सहित स्वीकृत' },
  ofSubmitted: (pct) => `जमा का ${pct}`,
  trendPrefix: 'काइज़ेन',
  trendSubmission: 'जमा',
  trendCompletion: 'पूर्णता',
  trendSuffix: 'ट्रेंड',
  topTitle: 'टॉप 5 ट्रेंड – विभाग',
  noDepartment: 'कोई विभाग नहीं',
  noData: 'अभी कोई काइज़ेन जमा नहीं हुआ।',
  department: 'विभाग',
  total: 'कुल',
  approvedSaving: 'स्वीकृत बचत',
  reviewWaiting: (n) => `${n} काइज़ेन आपकी समीक्षा की प्रतीक्षा में`,
  top3Section: 'बचत के अनुसार टॉप 3 स्वीकृत · पिछले 30 दिन',
  top3Empty: 'पिछले 30 दिनों में कोई काइज़ेन स्वीकृत नहीं हुआ। टॉप 3 वार्षिक बचत के क्रम में दिखते हैं।',
  queueEmpty: 'समीक्षा के लिए कुछ नहीं।',
  needsConnection: 'इन आँकड़ों के लिए इंटरनेट चाहिए। फिर से कोशिश के लिए नीचे खींचें।',
  listNeedsConnection: 'इस सूची के लिए इंटरनेट चाहिए। फिर से कोशिश के लिए नीचे खींचें।',
  kaizenNeedsConnection: 'यह काइज़ेन खोलने के लिए इंटरनेट चाहिए।',
  reviewTitle: 'समीक्षा',
  decision: { APPROVED: 'स्वीकार करें', SENT_BACK: 'वापस भेजें', REJECTED: 'अस्वीकार करें' },
  comment: 'टिप्पणी (वैकल्पिक)',
  reason: 'कारण (आवश्यक)',
  reasonRequired: 'वापस भेजने या अस्वीकार करने के लिए कारण ज़रूरी है।',
  confirm: { APPROVED: 'काइज़ेन स्वीकार करें', SENT_BACK: 'वापस भेजें', REJECTED: 'काइज़ेन अस्वीकार करें' },
  reviewed: (decision, no, author) =>
    decision === 'APPROVED' ? `${no} स्वीकृत किया` : decision === 'SENT_BACK' ? `${no} ${author} को वापस भेजा` : `${no} अस्वीकृत किया`,
  moreWaiting: (n) => (n === 0 ? 'समीक्षा के लिए और कुछ नहीं।' : `${n} और समीक्षा की प्रतीक्षा में।`),
  switchHint: 'मॉड्यूल कभी भी बदलें: स्क्रीन में सबसे ऊपर 5S | काइज़ेन से।',
  exportPdf: 'काइज़ेन शीट डाउनलोड करें (PDF)',
  exporting: 'PDF तैयार हो रहा है…',
  exportFailed: 'PDF नहीं बन सका। फिर से कोशिश करें।',
  by: (name) => `${name} द्वारा`,

  waitingDays: (d) => (d === 0 ? 'आज से प्रतीक्षा में' : `${d} दिन से प्रतीक्षा में`),
  oldestWaiting: (d) => (d === 0 ? 'सबसे पुराना आज आया है।' : `सबसे पुराना ${d} दिन से प्रतीक्षा में है।`),
  checkDue: (m) => `${m} दिन की जाँच बाकी`,
  checksSection: 'बाकी जाँच · क्या सुधार अब भी लागू है?',
  checksEmpty: 'कोई जाँच बाकी नहीं। स्वीकृत काइज़ेन 30, 60 और 90 दिन पर यहाँ फिर आते हैं।',
  sustainTitle: 'क्या अब भी लागू है? · 30, 60, 90 दिन',
  sustainResult: (m, ok) => `${m} दिन की जाँच: ${ok ? 'अब भी लागू' : 'लागू नहीं'}`,
  sustainNext: (m, date) => `अगली: ${m} दिन की जाँच, ${date} को।`,
  sustainAllDone: 'सभी जाँच पूरी हो गईं।',
  sustainDueSince: (m, date) => `${m} दिन की जाँच ${date} से बाकी है।`,
  sustainAsk: (m) => `${m} दिन की जाँच बाकी है। ज़ोन देखें: क्या सुधार अब भी लागू है?`,
  inPlace: 'अब भी लागू',
  notInPlace: 'लागू नहीं',
  sustainNote: 'टिप्पणी (वैकल्पिक)',
  sustainFound: 'आपने क्या देखा? (आवश्यक)',
  sustainFoundRequired: 'लागू नहीं है तो बताएँ कि क्या देखा।',
  recordCheck: (m) => `${m} दिन की जाँच दर्ज करें`,
  peopleTitle: 'लोग',
  participation: 'भागीदारी',
  leadersTakingPart: 'भाग लेने वाले ज़ोन लीडर',
  avgDaysToDecision: 'निर्णय तक औसत दिन',
  longestWait: 'अभी सबसे लंबी प्रतीक्षा',
  days: (v) => `${v} दिन`,
  topContributors: 'टॉप योगदानकर्ता',
  sustainCardTitle: 'क्या अब भी लागू है?',
};

const MR: KaizenStrings = {
  chooseWork: 'काम निवडा',
  switchModule: 'मॉड्यूल बदला',
  needAccess: 'या सुविधेसाठी तुम्हाला परवानगी हवी',
  needAccessBody: 'Kaizen च्या परवानगीसाठी तुमच्या Super Admin किंवा Coordinator ला सांगा.',
  fiveSShort: '5S',
  fiveS: '5S ऑडिट',
  fiveSLine: 'तुमच्या झोनचे ऑडिट करा, त्रुटी दूर करा',
  kaizen: 'कायझेन',
  kaizenLine: 'सुधारणा नोंदवा, आधी आणि नंतर',
  auditsInProgress: (n) => (n === 1 ? 'ऑडिट सुरू आहे' : 'ऑडिट सुरू आहेत'),
  nonconformitiesOwed: (n) => `${n} त्रुटी बाकी`,
  sentBack: () => 'कायझेन तुम्हाला परत पाठवले',
  drafts: (n) => `${n} मसुदे सादर केलेले नाहीत`,
  awaitingReview: () => 'तुमच्या पुनरावलोकनाच्या प्रतीक्षेत',
  nothingWaiting: 'तुमच्यासाठी काहीही बाकी नाही',
  open: (module) => `${module} उघडा`,

  status: { DRAFT: 'मसुदा', SUBMITTED: 'प्रतीक्षेत', APPROVED: 'मंजूर', SENT_BACK: 'परत पाठवले', REJECTED: 'नाकारले' },
  numberOnSync: 'अजून पाठवले नाही',
  before: 'आधी',
  after: 'नंतर',
  none: 'नाही',
  photoOnline: 'ऑनलाइन असताना फोटो दिसेल',
  fixAndResubmit: 'दुरुस्त करा आणि पुन्हा सादर करा',
  perYear: 'दरवर्षी',
  coordinator: 'कोऑर्डिनेटर',
  editResubmit: 'दुरुस्त करा आणि पुन्हा सादर करा',
  continueDraft: 'मसुदा पुढे भरा',
  reopen: (left) => `काइझेन बदला (${left} वेळा बाकी)`,
  reopenHint: 'काही चूक दिसली? ती दुरुस्त करा आणि पुन्हा सादर करा. पुन्हा सादर केल्यावर कोऑर्डिनेटर ते पाहतील.',
  reopenApprovedHint: 'काही चूक दिसली? ती दुरुस्त करा आणि पुन्हा सादर करा. हे मंजूर झाले आहे: पुन्हा सादर केल्यावर ते पुन्हा मंजुरीसाठी कोऑर्डिनेटरकडे जाईल.',
  reopenUsed: 'हे काइझेन सादर केल्यानंतर दोनदा बदलले आहे, आता ते पुन्हा बदलता येणार नाही.',
  notOnPhone: 'हे कायझेन या फोनवर नाही.',
  keep: 'राहू द्या',
  close: 'बंद करा',
  openPhoto: (kind) => (kind === 'BEFORE' ? 'आधीचा फोटो उघडा' : 'नंतरचा फोटो उघडा'),
  yes: 'होय',
  no: 'नाही',

  overview: 'आढावा',
  newKaizen: 'नवीन कायझेन',
  history: 'इतिहास',
  last30Days: 'मागील 30 दिवस',
  submitted: 'सादर',
  approved: 'मंजूर',
  pending: 'प्रतीक्षेत',
  returned: 'परत आलेले',
  newButton: 'नवीन कायझेन',
  now: 'आत्ता',
  waiting: 'प्रतीक्षेत',
  needsFix: 'तुमची दुरुस्ती बाकी',
  byYou: 'तुम्ही',
  byCoordinator: 'कोऑर्डिनेटरने',
  forReview: 'कोऑर्डिनेटरकडे',
  sentBackToYou: 'तुम्हाला परत पाठवले',
  needsFixSection: 'तुमची दुरुस्ती बाकी',
  draftsSection: 'मसुदे',
  awaitingSection: 'पुनरावलोकनाच्या प्रतीक्षेत',
  approvedSection: 'मंजूर · मागील 30 दिवस',
  noneApproved: 'मागील 30 दिवसांत एकही कायझेन मंजूर झाले नाही.',
  historyEmpty: 'अजून एकही कायझेन नाही. नवीन कायझेनमधून पहिले नोंदवा.',
  kaizenCount: (n) => `${n} कायझेन`,
  firstKaizenTitle: 'तुमचे पहिले कायझेन नोंदवा',
  firstKaizenDetail: 'एक सुधारणा: समस्या, तुम्ही काय बदलले, आणि आधी व नंतरचे फोटो. तुमचे कोऑर्डिनेटर त्याचे पुनरावलोकन करतील.',
  submittedTitle: 'कायझेन सादर झाले',
  resubmittedTitle: 'कायझेन पुन्हा सादर झाले',
  draftChoiceTitle: (n) => (n === 1 ? 'तुमचा एक मसुदा बाकी आहे' : `तुमचे ${n} मसुदे बाकी आहेत`),
  draftFrom: (date, title) => `${date} चा मसुदा: ${title}`,
  untitled: 'शीर्षक नाही',
  startNew: 'नवीन सुरू करा',
  deleteDraft: 'मसुदा हटवा',
  deleteDraftQuestion: 'हा मसुदा हटवायचा? तो या फोनवरून आणि तुमच्या मसुद्यांतून काढला जाईल. हे परत आणता येणार नाही.',

  step: {
    details: 'कायझेन तपशील',
    team: 'टीम सदस्य',
    theme: 'कायझेन विषय',
    problem: 'समस्या',
    countermeasure: 'उपाय',
    before: 'उपायापूर्वी',
    after: 'उपायानंतर',
    wastes: 'कोणता अपव्यय कमी केला',
    parameters: 'निकष',
    horizontal: 'इतर मशीनवर वापरता येईल?',
    benefits: 'फायदे / बचत',
    people: 'मूळ कारण आणि लोक',
  },
  field: {
    department: 'विभाग',
    machine: 'मशीन',
    lineArea: 'लाइन / विभाग',
    implementedOn: 'अंमलबजावणीची तारीख',
    teamMembers: 'टीम सदस्य',
    theme: 'विषय',
    target: 'लक्ष्य (ऐच्छिक)',
    targetDate: 'लक्ष्य तारीख (ऐच्छिक)',
    problem5w1h: 'समस्या [5W1H]',
    countermeasure: 'उपाय',
    benefits: 'फायदे, परिणाम आणि बचतीची गणना',
    annualSaving: 'वार्षिक बचत, ₹',
    implementationCost: 'अंमलबजावणीचा खर्च, ₹',
    rootCause4m: 'मूळ कारण [4M]',
    analysis7qc: 'विश्लेषण [7 QC tools] (ऐच्छिक)',
    ideaBy: 'कल्पना कोणाची',
    implementedBy: 'अंमलबजावणी कोणी केली',
  },
  clearDate: 'तारीख काढा',
  fromCalculator: 'कॅल्क्युलेटरमधून. हे बदलण्यासाठी गणना बदला.',
  hint: {
    department: 'झोन निवडा, विभाग लिहा, किंवा दोन्ही.',
    teamMembers: 'नावे, स्वल्पविरामाने वेगळी',
    theme: 'एका ओळीत: तुम्ही काय सुधारले. उदा. P-04 डायवर क्विक-रिलीज क्लॅम्प',
    problem5w1h: 'काय, कुठे, केव्हा, कोण, कोणते आणि कसे. उदा. P-04 वर डाय बदलायला 40 मिनिटे लागतात कारण…',
    rootCause4m: 'मनुष्य, मशीन, पद्धत की साहित्य: कशामुळे झाले, आणि का?',
    analysis7qc: 'ऐच्छिक. उदा. पॅरेटो चार्ट, फिशबोन, चेक शीट',
    benefits: 'काय बदलले, शक्य असल्यास आकड्यांत. उदा. चेंजओव्हर 40 → 12 मिनिटे',
    implementationCost: 'हे लागू करायला किती खर्च आला. काहीही खर्च आला नसेल तर 0 लिहा.',
  },
  beforeHint: 'ऐच्छिक. आत्ता फोटो काढा किंवा गॅलरीतून निवडा: समस्या आधीच दूर झाली असेल तर जुना फोटोही चालेल.',
  afterHint: 'ऐच्छिक. सुधारणेनंतरचे तेच दृश्य. आत्ता फोटो काढा किंवा गॅलरीतून निवडा.',
  zone: 'झोन',
  zoneOptional: 'झोन',
  noZoneChoice: 'झोन नाही',
  zoneOrDepartment: 'झोन किंवा विभाग',
  zoneOrDepartmentError: 'झोन निवडा किंवा विभाग लिहा.',
  waste: {
    DEFECTS: 'दोष',
    OVERPRODUCTION: 'अतिरिक्त उत्पादन',
    WAITING_TIME: 'प्रतीक्षा वेळ',
    NON_UTILIZED_TALENT: 'न वापरलेले कौशल्य',
    TRANSPORTATION: 'वाहतूक',
    INVENTORY: 'साठा',
    MOTION: 'हालचाल',
    EXTRA_PROCESSING: 'अतिरिक्त प्रक्रिया',
  },
  parameter: {
    PRODUCTIVITY: 'उत्पादकता',
    QUALITY: 'गुणवत्ता',
    COST: 'खर्च',
    DELIVERY: 'डिलिव्हरी',
    SAFETY: 'सुरक्षितता',
    MORALE: 'मनोबल',
  },
  horizontalQuestion: 'हे इतर मशीन किंवा लाइनवर लागू करता येईल का?',
  required: 'आवश्यक',
  optional: 'ऐच्छिक',
  done: '✓ पूर्ण',
  next: 'पुढे',
  submit: 'कायझेन सादर करा',
  resubmit: 'पुन्हा सादर करा',
  takePhoto: 'फोटो काढा',
  retakePhoto: 'पुन्हा फोटो काढा',
  fromGallery: 'गॅलरीतून',
  removePhoto: 'फोटो काढून टाका',
  editPhoto: 'फोटो संपादित करा',
  highlight: 'हायलाइट',
  erase: 'पुसा',
  eraseHint: 'खूण काढण्यासाठी तिच्यावर टॅप करा.',
  eraseNothing: 'काढण्यासाठी कोणतीही खूण नाही. या अपडेटपूर्वी ठेवलेल्या खुणा फोटोचा भाग आहेत: नव्याने सुरू करण्यासाठी फोटो पुन्हा घ्या.',
  crop: 'क्रॉप',
  applyCrop: 'क्रॉप लागू करा',
  rotate: 'फिरवा',
  undo: 'मागे घ्या',
  usePhoto: 'हा फोटो ठेवा',
  cancelPhoto: 'रद्द करा',
  markerYellow: 'पिवळा हायलाइटर',
  markerRed: 'लाल पेन',
  editFailed: 'फोटो बदलता आला नाही. पुन्हा प्रयत्न करा.',
  removePhotoQuestion: (kind) =>
    kind === 'BEFORE'
      ? 'आधीचा फोटो काढून टाकायचा? समस्या दूर झाली असेल तर त्याचा फोटो पुन्हा काढता येणार नाही.'
      : 'नंतरचा फोटो काढून टाकायचा?',
  cameraPrompt: (kind) => (kind === 'BEFORE' ? 'उपायापूर्वीच्या स्थितीचा फोटो काढा' : 'उपायानंतरच्या स्थितीचा फोटो काढा'),
  requiredError: 'हे भरा.',
  missingBanner: (n, list) => `${n} आवश्यक माहिती बाकी: ${list}.`,
  progress: (done, total) => `${total} पैकी ${done}`,
  requiredLeft: (n) => `${n} आवश्यक बाकी`,
  readyToSubmit: 'सादर करण्यास तयार',
  savedAsYouGo: 'प्रत्येक माहिती याच फोनवर लगेच जतन होते आणि सिग्नल मिळाल्यावर पाठवली जाते.',
  noZone: 'तुमचे युनिट अजून या फोनवर नाही. सिंक करा, किंवा कोऑर्डिनेटरला विचारा.',
  unit: 'युनिट',
  chooseFiling: 'हा कायझेन कोणत्या युनिटसाठी आहे?',
  noUnits: 'अजून कोणतेही युनिट नाही. आधी एक जोडा.',
  newUnit: 'नवीन युनिट',
  newPerson: 'नवीन व्यक्ती',
  badSaving: 'बचत रुपयांत लिहा, फक्त अंक.',
  notSaved: 'हा फोन काइझेन जतन करू शकला नाही. पुन्हा प्रयत्न करा; वारंवार असे झाल्यास या संदेशाचा स्क्रीनशॉट तुमच्या कोऑर्डिनेटरला पाठवा.',
  calc: {
    open: 'बचतीची गणना करा',
    edit: 'गणना बदला',
    intro: 'काइझेनमुळे काय वाचले ते निवडा आणि आकडे भरा. गणना काइझेनसोबत ठेवली जाते, म्हणजे तपासणाऱ्याला ती दिसते.',
    type: 'कशाची बचत झाली?',
    add: 'आणखी एक बचत जोडा',
    remove: 'ही बचत काढा',
    addPick: 'बचतीचा प्रकार',
    addPlaceholder: 'निवडण्यासाठी टॅप करा: मनुष्यबळ, साहित्य, दोष…',
    missing: 'अजून भरायचे:',
    total: 'एकूण वार्षिक बचत',
    totalOf: (count) => `${count} बचतींची एकूण, दर वर्षी`,
    cost: 'अंमलबजावणीचा खर्च, ₹ (एकदाच)',
    use: 'ही बचत घ्या',
    close: 'बंद करा',
    working: 'बचतीची गणना कशी झाली',
    tableKaizen: 'काइझेन',
    tableAnnual: 'वार्षिक बचत',
    tableCost: 'अंमलबजावणीचा खर्च',
    tableTotal: 'एकूण वार्षिक बचत',
    firstYear: 'पहिल्या वर्षाची बचत',
    firstYearHint: 'वार्षिक बचत − अंमलबजावणीचा खर्च',
    laterYears: 'दुसऱ्या वर्षापासून बचत',
    laterYearsHint: 'वार्षिक बचत: खर्च फक्त एकदाच होतो',
  },
  submittedNote: 'सादर झाले. सिग्नल मिळाल्यावर ते तुमच्या कोऑर्डिनेटरकडे पोहोचेल.',

  kaizens: 'कायझेन',
  myUnit: 'माझे युनिट',
  profile: 'प्रोफाइल',
  analysis: 'विश्लेषण',
  all: 'सर्व',
  period: { overall: 'एकूण', year: 'वर्ष', month: 'महिना' },
  atAGlance: 'कायझेन एका दृष्टीक्षेपात',
  rejectionRatio: 'नाकारण्याचे प्रमाण',
  acceptanceRatio: 'मंजुरीचे प्रमाण',
  funnelTitle: 'कायझेन फनेल',
  funnelStage: { SUBMITTED: 'सादर', REVIEWED: 'पुनरावलोकन झाले', APPROVED: 'मंजूर', APPROVED_WITH_SAVING: 'बचतीसह मंजूर' },
  ofSubmitted: (pct) => `सादरपैकी ${pct}`,
  trendPrefix: 'कायझेन',
  trendSubmission: 'सादरीकरण',
  trendCompletion: 'पूर्णता',
  trendSuffix: 'ट्रेंड',
  topTitle: 'टॉप 5 ट्रेंड – विभाग',
  noDepartment: 'विभाग नाही',
  noData: 'अजून एकही कायझेन सादर झाले नाही.',
  department: 'विभाग',
  total: 'एकूण',
  approvedSaving: 'मंजूर बचत',
  reviewWaiting: (n) => `${n} कायझेन तुमच्या पुनरावलोकनाच्या प्रतीक्षेत`,
  top3Section: 'बचतीनुसार टॉप 3 मंजूर · मागील 30 दिवस',
  top3Empty: 'मागील 30 दिवसांत एकही कायझेन मंजूर झाले नाही. टॉप 3 वार्षिक बचतीनुसार दिसतात.',
  queueEmpty: 'पुनरावलोकनासाठी काहीही नाही.',
  needsConnection: 'या आकड्यांसाठी इंटरनेट लागते. पुन्हा प्रयत्नासाठी खाली ओढा.',
  listNeedsConnection: 'या यादीसाठी इंटरनेट लागते. पुन्हा प्रयत्नासाठी खाली ओढा.',
  kaizenNeedsConnection: 'हे कायझेन उघडण्यासाठी इंटरनेट लागते.',
  reviewTitle: 'पुनरावलोकन',
  decision: { APPROVED: 'मंजूर करा', SENT_BACK: 'परत पाठवा', REJECTED: 'नाकारा' },
  comment: 'टिप्पणी (ऐच्छिक)',
  reason: 'कारण (आवश्यक)',
  reasonRequired: 'परत पाठवण्यासाठी किंवा नाकारण्यासाठी कारण आवश्यक आहे.',
  confirm: { APPROVED: 'कायझेन मंजूर करा', SENT_BACK: 'परत पाठवा', REJECTED: 'कायझेन नाकारा' },
  reviewed: (decision, no, author) =>
    decision === 'APPROVED' ? `${no} मंजूर केले` : decision === 'SENT_BACK' ? `${no} ${author} यांना परत पाठवले` : `${no} नाकारले`,
  moreWaiting: (n) => (n === 0 ? 'पुनरावलोकनासाठी आणखी काहीही नाही.' : `आणखी ${n} पुनरावलोकनाच्या प्रतीक्षेत.`),
  switchHint: 'मॉड्यूल कधीही बदला: स्क्रीनच्या सर्वात वर 5S | कायझेन वरून.',
  exportPdf: 'कायझेन शीट डाउनलोड करा (PDF)',
  exporting: 'PDF तयार होत आहे…',
  exportFailed: 'PDF तयार झाले नाही. पुन्हा प्रयत्न करा.',
  by: (name) => `${name} यांनी`,

  waitingDays: (d) => (d === 0 ? 'आजपासून प्रतीक्षेत' : `${d} दिवसांपासून प्रतीक्षेत`),
  oldestWaiting: (d) => (d === 0 ? 'सर्वात जुने आज आले आहे.' : `सर्वात जुने ${d} दिवसांपासून प्रतीक्षेत आहे.`),
  checkDue: (m) => `${m} दिवसांची तपासणी बाकी`,
  checksSection: 'बाकी तपासण्या · सुधारणा अजून टिकून आहे का?',
  checksEmpty: 'कोणतीही तपासणी बाकी नाही. मंजूर कायझेन 30, 60 आणि 90 दिवसांनी इथे परत येतात.',
  sustainTitle: 'अजून टिकून आहे का? · 30, 60, 90 दिवस',
  sustainResult: (m, ok) => `${m} दिवसांची तपासणी: ${ok ? 'अजून टिकून आहे' : 'टिकून नाही'}`,
  sustainNext: (m, date) => `पुढील: ${m} दिवसांची तपासणी, ${date} रोजी.`,
  sustainAllDone: 'सर्व तपासण्या पूर्ण झाल्या.',
  sustainDueSince: (m, date) => `${m} दिवसांची तपासणी ${date} पासून बाकी आहे.`,
  sustainAsk: (m) => `${m} दिवसांची तपासणी बाकी आहे. झोन पाहा: सुधारणा अजून टिकून आहे का?`,
  inPlace: 'अजून टिकून आहे',
  notInPlace: 'टिकून नाही',
  sustainNote: 'टिप्पणी (ऐच्छिक)',
  sustainFound: 'तुम्हाला काय दिसले? (आवश्यक)',
  sustainFoundRequired: 'टिकून नसेल तर काय दिसले ते लिहा.',
  recordCheck: (m) => `${m} दिवसांची तपासणी नोंदवा`,
  peopleTitle: 'लोक',
  participation: 'सहभाग',
  leadersTakingPart: 'सहभागी झोन लीडर',
  avgDaysToDecision: 'निर्णयापर्यंत सरासरी दिवस',
  longestWait: 'सध्याची सर्वात मोठी प्रतीक्षा',
  days: (v) => `${v} दिवस`,
  topContributors: 'टॉप योगदानकर्ते',
  sustainCardTitle: 'अजून टिकून आहे का?',
};

export const KAIZEN_STRINGS: Record<AppLanguage, KaizenStrings> = { en: EN, hi: HI, mr: MR };

/**
 * A status's colour. The three decisions never share one, on every screen (owner,
 * 2026-10-10): Approved green, Sent back amber, Rejected red. Waiting is teal, a colour no
 * decision uses. Green is Approved and nothing else in Kaizen (owner, 2026-10-07).
 */
export const KAIZEN_STATUS_TONE: Record<KaizenStatus, 'ok' | 'warn' | 'crit' | 'muted' | 'accent'> = {
  DRAFT: 'muted',
  SUBMITTED: 'accent',
  APPROVED: 'ok',
  SENT_BACK: 'warn',
  REJECTED: 'crit',
};

/** A review decision's colour, on its choice and its button: the same as the status it makes. */
export const DECISION_TONE = { APPROVED: 'ok', SENT_BACK: 'warn', REJECTED: 'crit' } as const;

/** A status's symbol, beside its word on every chip. */
export const KAIZEN_STATUS_ICON: Record<KaizenStatus, IconName> = {
  DRAFT: 'edit',
  SUBMITTED: 'schedule',
  APPROVED: 'check-circle',
  SENT_BACK: 'undo',
  REJECTED: 'cancel',
};
