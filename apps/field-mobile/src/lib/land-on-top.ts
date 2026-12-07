import { createContext, useContext } from 'react';
import type { ScrollView, View } from 'react-native';

/**
 * Opening a topic (a step, a saving line, a Zone) lands its heading at the top of the screen
 * (owner, 2026-11-29), on the web and a phone alike. The heading's place is measured live
 * against the scroll content, never taken from a layout event, which the web does not send
 * when a box only moves.
 */
export type LandOnTop = (node: View | null | undefined, animated?: boolean) => void;

/** Scrolls `scroller` so `node` sits `gap` below its top edge. */
export function landOnTop(scroller: ScrollView | null, node: View | null | undefined, gap: number, animated = true): void {
  const content = (scroller as unknown as { getInnerViewRef?: () => View | null } | null)?.getInnerViewRef?.() ?? null;
  if (!scroller || !node || !content) return;
  node.measureLayout(content, (_x, y) => scroller.scrollTo({ y: Math.max(0, y - gap), animated }), () => undefined);
}

/** The screen's scroll, for a topic nested in a component that does not own it (the saving calculator). */
export const LandOnTopContext = createContext<LandOnTop>(() => undefined);

export function useLandOnTop(): LandOnTop {
  return useContext(LandOnTopContext);
}
