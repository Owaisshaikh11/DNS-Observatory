/**
 * Shared Framer Motion variant configuration mappings.
 *
 * Phase 7 note: the original objects carried a top-level `transition`
 * key beside the variant labels. Framer Motion never reads that key
 * (transitions resolve from the selected variant's own `transition`
 * field or the component's `transition` prop), so those dead keys
 * were dropped in the TS conversion — runtime values that are
 * actually resolved are unchanged. See the Q15 follow-up on #26.
 */
import type { Variants } from 'framer-motion';

// Page-level transition variants
export const pageVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, y: -40 }
};

// Input error shaking animation mapping
export const inputErrorVariants: Variants = {
  shake: { x: [-12, 12, -10, 10, -5, 5, 0] }
};

// Accordion (collapsible panel) vertical expansion variants
export const accordionVariants: Variants = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1 },
  exit: { height: 0, opacity: 0 }
};

// Dropdown popup fade-in variants
export const dropdownVariants: Variants = {
  initial: { opacity: 0, y: -5 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -5 }
};

// Overlay backdrop fade variants
export const overlayVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 }
};

// Slide-out drawer animations (Right to Left)
export const drawerVariants: Variants = {
  initial: { x: '100%' },
  animate: { x: 0 },
  exit: { x: '100%' }
};

// Bento Box card hover animations
export const bentoVariants: Variants = {
  initial: { opacity: 0, y: 40 },
  animate: { opacity: 1, y: 0 }
};
