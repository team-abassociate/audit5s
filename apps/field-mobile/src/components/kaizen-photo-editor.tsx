import { useEffect, useRef, useState } from 'react';
import { Image, Modal, PanResponder, Pressable, View, type GestureResponderEvent, type PanResponderGestureState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  addStroke,
  applyPhotoStep,
  eraseStroke,
  finishPhoto,
  reopenPhotoEdit,
  type CropRect as Rect,
  type EditableImage,
  type PhotoEditState,
  type PhotoEditStep,
} from '../lib/capture/photo-edit';
import { rotateRect, strokeAt, type MarkupColour, type Stroke } from '../lib/capture/photo-markup';
import { create } from 'zustand';
import { discardProcessedPhoto, type ProcessedImage } from '../lib/capture/media';
import { KAIZEN_STRINGS } from '../lib/kaizen-strings';
import { useLanguage } from '../lib/language-provider';
import { ledgerMarkup } from '../lib/ledger';
import { createThemedStyles } from '../lib/theme';
import { Button, ErrorBanner, Heading } from './ui';

/**
 * One screen, no modes (owner, 2026-11-30): a swatch picks the pen or the eraser; a corner drag
 * always sets the crop box, and the Crop button that then appears cuts the photo at once, as a
 * phone's camera app does. Marks and the box live side by side: draw then crop, or crop then
 * draw, and neither undoes the other. "Use photo" still applies a box left uncut.
 */
type Tool = 'mark' | 'erase';
type Grab = 'tl' | 'tr' | 'bl' | 'br' | null;

/** How thick each mark is on screen, so it reads the same on any photo. */
const STROKE_DP: Record<MarkupColour, number> = { yellow: 22, red: 5 };
/** A new point once the finger has moved this far: enough for a smooth line, few enough Views. */
const POINT_SPACING_DP = 4;
/** A corner is grabbed within a 48dp target; a crop is never smaller than that. */
const HANDLE_REACH_DP = 32;
const MIN_CROP_DP = 48;
/** A thin red line is hard to hit exactly with a finger: a tap this near it still counts. */
const ERASE_REACH_DP = 16;

/**
 * Crop, rotate and highlight a Kaizen photo before it is kept (owner, 2026-11-06), whether it
 * came from the camera or the gallery. Plain Views and `PanResponder`, as the phone's charts
 * are plain Views (R-48), so this ships without a new APK and runs the same in `/field`.
 *
 * `source` is the photo before any edit and `steps` the edits it already has. It reopens on the
 * whole photo with its marks and its crop as a box still to adjust, and Undo can take back
 * what was done before the photo was last kept.
 *
 * `onDone(null)` means nothing was changed: the caller keeps the photo it already has.
 */
/** The 5S photo waiting in the editor, and who is waiting for it. One at a time. */
const usePhotoEdit = create<{ image: ProcessedImage; settle: (kept: ProcessedImage | null) => void } | null>(() => null);

/**
 * The same editor for a 5S photo (user, 2026-11-26): opens on `image` and resolves with the
 * photo to keep — edited, or `image` as it was — or null when the person cancels, which
 * discards it. No edit history is kept, so a kept 5S photo is not re-edited later.
 * Needs `<PhotoEditHost />` mounted (the root layout).
 */
export function editPhoto(image: ProcessedImage): Promise<ProcessedImage | null> {
  return new Promise((resolve) => {
    usePhotoEdit.setState({
      image,
      settle: (kept) => {
        usePhotoEdit.setState(null, true);
        if (kept !== image) void discardProcessedPhoto(image.uri);
        resolve(kept);
      },
    });
  });
}

export function PhotoEditHost() {
  const pending = usePhotoEdit();
  if (!pending) return null;
  return (
    <KaizenPhotoEditor
      key={pending.image.uri}
      source={pending.image}
      onCancel={() => pending.settle(null)}
      onDone={(edited) => pending.settle(edited?.image ?? pending.image)}
    />
  );
}

export function KaizenPhotoEditor({
  source,
  steps = [],
  onDone,
  onCancel,
}: {
  source: EditableImage;
  steps?: readonly PhotoEditStep[];
  onDone: (edited: { image: ProcessedImage; steps: readonly PhotoEditStep[] } | null) => void;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { language } = useLanguage();
  const t = KAIZEN_STRINGS[language];
  const [history, setHistory] = useState<PhotoEditState[]>([]);
  const [current, setCurrent] = useState<PhotoEditState>({ image: source, strokes: [], steps: [] });
  // The state it opened in: finishing here changes nothing, however it got back here.
  const opened = useRef(current);
  const [replayed, setReplayed] = useState(steps.length === 0);
  const [tool, setTool] = useState<Tool>('mark');
  const [colour, setColour] = useState<MarkupColour>('yellow');
  const [drawing, setDrawing] = useState<Stroke | null>(null);
  const [crop, setCrop] = useState<Rect | null>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [busy, setBusy] = useState(!replayed);
  const [failed, setFailed] = useState(false);

  const { image } = current;
  const scale = frame.width > 0 ? Math.min(frame.width / image.width, frame.height / image.height) : 0;
  const whole: Rect = { x: 0, y: 0, width: image.width, height: image.height };
  // What keeping the photo now would keep: a box being dragged, else a reopened photo's crop.
  const kept = crop ?? current.pendingCrop ?? null;
  const shownCrop = kept ?? whole;
  // Something to cut: a box moved in from the edges, or a reopened photo's saved crop.
  const croppable = kept !== null && !sameRect(wholePixels(kept), wholePixels(whole));
  // How much history there was when the box was first moved: Undo takes back what came after
  // it first, so a mark drawn after setting the box goes before the box does.
  const cropFrom = useRef(0);

  const push = (next: PhotoEditState) => {
    // Through the ref: a drag can erase two marks before the next render.
    const before = live.current.current;
    live.current.current = next;
    setHistory((past) => [...past, before]);
    setCurrent(next);
    // A box still being set stays: marks drawn or erased now are kept inside it when it is
    // applied (owner, 2026-11-30: drawing used to drop the crop).
  };
  /** The mark under this point, if any, is gone. */
  const eraseAt = (at: { x: number; y: number }) => {
    const { current: now, scale: zoom } = live.current;
    const index = strokeAt(now.strokes, at, ERASE_REACH_DP / zoom);
    if (index >= 0) push(eraseStroke(now, index));
  };

  // The responder lives for the whole screen, so it reads the latest values through here.
  const live = useRef({ tool, colour, scale, image, shownCrop, current, push, eraseAt, crop, historyLength: history.length });
  live.current = { tool, colour, scale, image, shownCrop, current, push, eraseAt, crop, historyLength: history.length };
  const gesture = useRef<{ grab: Grab; rect: Rect; start: { x: number; y: number }; stroke: Stroke | null }>({
    grab: null,
    rect: whole,
    start: { x: 0, y: 0 },
    stroke: null,
  });

  const erasedTo = useRef({ x: 0, y: 0 });

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event: GestureResponderEvent) => {
        const { tool: active, colour: ink, scale: zoom, shownCrop: rect } = live.current;
        if (zoom === 0) return;
        const start = { x: event.nativeEvent.locationX / zoom, y: event.nativeEvent.locationY / zoom };
        // A corner is a crop whatever the tool, so cropping needs no mode of its own.
        const grab = grabOf(rect, start, HANDLE_REACH_DP / zoom);
        if (grab) {
          gesture.current = { ...gesture.current, start, rect, grab, stroke: null };
        } else if (active === 'mark') {
          const stroke = { colour: ink, width: STROKE_DP[ink] / zoom, points: [start] };
          gesture.current = { ...gesture.current, start, grab: null, stroke };
          setDrawing(stroke);
        } else if (active === 'erase') {
          gesture.current = { ...gesture.current, start, grab: null, stroke: null };
          erasedTo.current = start;
          live.current.eraseAt(start);
        }
      },
      onPanResponderMove: (_event, moved: PanResponderGestureState) => {
        const { tool: active, scale: zoom, image: picture, eraseAt: erase } = live.current;
        if (zoom === 0) return;
        const { start, stroke, grab, rect } = gesture.current;
        if (grab) {
          if (live.current.crop === null) cropFrom.current = live.current.historyLength;
          setCrop(moveCrop(rect, grab, moved.dx / zoom, moved.dy / zoom, picture, MIN_CROP_DP / zoom));
        } else if (active === 'erase') {
          // Along the whole way from the last position: a fast swipe reports few, far apart.
          const from = erasedTo.current;
          const to = { x: start.x + moved.dx / zoom, y: start.y + moved.dy / zoom };
          const hops = Math.max(1, Math.ceil((Math.hypot(to.x - from.x, to.y - from.y) * zoom) / ERASE_REACH_DP));
          for (let hop = 1; hop <= hops; hop += 1) {
            erase({ x: from.x + ((to.x - from.x) * hop) / hops, y: from.y + ((to.y - from.y) * hop) / hops });
          }
          erasedTo.current = to;
        } else if (stroke) {
          const point = { x: start.x + moved.dx / zoom, y: start.y + moved.dy / zoom };
          const last = stroke.points[stroke.points.length - 1]!;
          if (Math.hypot(point.x - last.x, point.y - last.y) * zoom < POINT_SPACING_DP) return;
          const longer = { ...stroke, points: [...stroke.points, point] };
          gesture.current.stroke = longer;
          setDrawing(longer);
        }
      },
      onPanResponderRelease: () => {
        const { stroke } = gesture.current;
        if (!stroke) return;
        gesture.current.stroke = null;
        setDrawing(null);
        const { current: now, push: keep } = live.current;
        keep(addStroke(now, stroke));
      },
    }),
  ).current;

  /** One step that takes a moment. A frame goes by first, so "busy" shows before the work starts. */
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await new Promise((resolve) => setTimeout(resolve, 16));
      await work();
    } catch (cause) {
      console.error('photo edit failed', cause);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (replayed) return;
    void run(async () => {
      const states = await reopenPhotoEdit(source, steps);
      const last = states[states.length - 1]!;
      opened.current = last;
      setHistory(states.slice(0, -1));
      setCurrent(last);
    }).then(() => setReplayed(true));
    // Once, on opening: it fills in the state everything after it edits.
  }, []);

  const rotate = () =>
    run(async () => {
      push(await applyPhotoStep(current, { type: 'rotate' }));
      // A box being set turns with the photo rather than being lost.
      if (crop) setCrop(rotateRect(crop, image.height));
    });
  /** The Crop button: the photo is cut now, so the person sees it cropped (owner, 2026-11-30). */
  const applyCrop = () => {
    if (!kept) return;
    void run(async () => {
      const { pendingCrop: _saved, ...base } = current;
      void _saved;
      push(await applyPhotoStep(base, { type: 'crop', rect: wholePixels(kept) }));
      setCrop(null);
    });
  };
  const undo = () => {
    // The box was set after everything still in the history: its corners go back first.
    if (crop && history.length <= cropFrom.current) return setCrop(null);
    const previous = history[history.length - 1];
    if (!previous) return setCrop(null);
    setHistory(history.slice(0, -1));
    setCurrent(previous);
  };
  const finish = () => {
    if (current === opened.current && crop === null) return onDone(null);
    void run(async () => {
      const final = kept ? await applyPhotoStep(current, { type: 'crop', rect: wholePixels(kept) }) : current;
      onDone({ image: await finishPhoto(final.image, final.strokes), steps: final.steps });
    });
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <View style={[styles.screen, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
        <Heading>{t.editPhoto}</Heading>
        <View
          style={styles.frame}
          onLayout={({ nativeEvent: { layout } }) => setFrame({ width: layout.width, height: layout.height })}
        >
          {scale > 0 && replayed ? (
            // Sized to the photo, so a touch's position in here is its position on the photo.
            <View style={[styles.stage, { width: image.width * scale, height: image.height * scale }]} {...responder.panHandlers}>
              <View style={styles.fill} pointerEvents="none">
                <Image source={{ uri: image.uri }} style={styles.fill} accessibilityLabel={t.editPhoto} />
                {[...current.strokes, ...(drawing ? [drawing] : [])].map((stroke, index) => (
                  <StrokeView key={index} stroke={stroke} scale={scale} />
                ))}
                <CropOverlay rect={shownCrop} image={image} scale={scale} />
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.row}>
          {(Object.keys(ledgerMarkup) as MarkupColour[]).map((option) => {
            const on = tool === 'mark' && colour === option;
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={option === 'yellow' ? t.markerYellow : t.markerRed}
                onPress={() => {
                  setColour(option);
                  setTool('mark');
                }}
                style={[styles.swatch, on && styles.swatchOn]}
              >
                <View style={[styles.swatchInk, { backgroundColor: ledgerMarkup[option].hex }]} />
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: tool === 'erase', disabled: current.strokes.length === 0 }}
            accessibilityLabel={t.erase}
            accessibilityHint={current.strokes.length === 0 ? t.eraseNothing : t.eraseHint}
            disabled={current.strokes.length === 0 && tool !== 'erase'}
            onPress={() => setTool('erase')}
            style={[styles.swatch, tool === 'erase' && styles.swatchOn, current.strokes.length === 0 && tool !== 'erase' && styles.swatchOff]}
          >
            {/* A drawn eraser block: the icon set has no eraser. */}
            <View style={styles.eraser}>
              <View style={styles.eraserTip} />
            </View>
          </Pressable>
          <View style={styles.flex}>
            <Button title={t.rotate} icon="rotate-right" variant="secondary" compact disabled={busy} onPress={() => void rotate()} />
          </View>
          {croppable ? (
            <View style={styles.flex}>
              <Button testID="kaizen-photo-crop" title={t.crop} icon="crop" compact disabled={busy} onPress={applyCrop} />
            </View>
          ) : null}
          <View style={styles.flex}>
            <Button title={t.undo} icon="undo" variant="secondary" compact disabled={busy || (history.length === 0 && crop === null)} onPress={undo} />
          </View>
        </View>
        <ErrorBanner message={failed ? t.editFailed : null} />
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button title={t.cancelPhoto} icon="close" variant="secondary" disabled={busy} onPress={onCancel} />
          </View>
          <View style={styles.flex}>
            <Button testID="kaizen-photo-use" title={t.usePhoto} icon="check" busy={busy} onPress={finish} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function wholePixels(rect: Rect): Rect {
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
}

function grabOf(rect: Rect, at: { x: number; y: number }, reach: number): Grab {
  const near = (x: number, y: number) => Math.hypot(at.x - x, at.y - y) <= reach;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  if (near(rect.x, rect.y)) return 'tl';
  if (near(right, rect.y)) return 'tr';
  if (near(rect.x, bottom)) return 'bl';
  if (near(right, bottom)) return 'br';
  return null;
}

function moveCrop(rect: Rect, grab: Exclude<Grab, null>, dx: number, dy: number, image: EditableImage, least: number): Rect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  if (grab === 'tl' || grab === 'bl') left = Math.min(Math.max(left + dx, 0), right - least);
  else right = Math.max(Math.min(right + dx, image.width), left + least);
  if (grab === 'tl' || grab === 'tr') top = Math.min(Math.max(top + dy, 0), bottom - least);
  else bottom = Math.max(Math.min(bottom + dy, image.height), top + least);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A mark as short rounded bars. One compositing group, so overlaps don't darken the highlighter. */
function StrokeView({ stroke, scale }: { stroke: Stroke; scale: number }) {
  const width = stroke.width * scale;
  const { hex, alpha } = ledgerMarkup[stroke.colour];
  return (
    <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, opacity: alpha }} needsOffscreenAlphaCompositing>
      {stroke.points.map((point, index) => {
        const from = stroke.points[index - 1] ?? point;
        const x = (from.x + point.x) * (scale / 2);
        const y = (from.y + point.y) * (scale / 2);
        const length = Math.hypot(point.x - from.x, point.y - from.y) * scale + width;
        return (
          <View
            key={index}
            style={{
              position: 'absolute',
              left: x - length / 2,
              top: y - width / 2,
              width: length,
              height: width,
              borderRadius: width / 2,
              backgroundColor: hex,
              transform: [{ rotate: `${Math.atan2(point.y - from.y, point.x - from.x)}rad` }],
            }}
          />
        );
      })}
    </View>
  );
}

const CORNER_DP = 24;

/** What the crop would cut away is dimmed, with a corner mark at each of the four handles. */
function CropOverlay({ rect, image, scale }: { rect: Rect; image: EditableImage; scale: number }) {
  const styles = useStyles();
  const left = rect.x * scale;
  const top = rect.y * scale;
  const width = rect.width * scale;
  const height = rect.height * scale;
  const fullWidth = image.width * scale;
  const fullHeight = image.height * scale;
  return (
    <View style={styles.fill}>
      <View style={[styles.dim, { left: 0, top: 0, width: fullWidth, height: top }]} />
      <View style={[styles.dim, { left: 0, top: top + height, width: fullWidth, height: fullHeight - top - height }]} />
      <View style={[styles.dim, { left: 0, top, width: left, height }]} />
      <View style={[styles.dim, { left: left + width, top, width: fullWidth - left - width, height }]} />
      <View style={[styles.cropBox, { left, top, width, height }]} />
      {/* Corner brackets inside the box, so the photo's own edge never clips them. */}
      <View style={[styles.corner, { left, top, borderLeftWidth: 4, borderTopWidth: 4 }]} />
      <View style={[styles.corner, { left: left + width - CORNER_DP, top, borderRightWidth: 4, borderTopWidth: 4 }]} />
      <View style={[styles.corner, { left, top: top + height - CORNER_DP, borderLeftWidth: 4, borderBottomWidth: 4 }]} />
      <View
        style={[styles.corner, { left: left + width - CORNER_DP, top: top + height - CORNER_DP, borderRightWidth: 4, borderBottomWidth: 4 }]}
      />
    </View>
  );
}

const useStyles = createThemedStyles((theme) => ({
  screen: { flex: 1, backgroundColor: theme.color.ground, paddingHorizontal: theme.space.md, gap: theme.space.sm },
  frame: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  stage: { overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm },
  flex: { flex: 1 },
  swatch: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.color.rule,
  },
  swatchOn: { borderWidth: 2, borderColor: theme.color.ink },
  swatchInk: { width: 24, height: 24, borderRadius: theme.radius.pill },
  swatchOff: { opacity: 0.4 },
  eraser: {
    width: 26,
    height: 14,
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: theme.color.ink,
    backgroundColor: theme.color.surface,
    overflow: 'hidden',
    transform: [{ rotate: '-35deg' }],
  },
  eraserTip: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 9, backgroundColor: theme.color.rule },
  dim: { position: 'absolute', backgroundColor: theme.color.scrim },
  cropBox: { position: 'absolute', borderWidth: 2, borderColor: theme.color.surface },
  corner: { position: 'absolute', width: CORNER_DP, height: CORNER_DP, borderColor: theme.color.surface },
}));
