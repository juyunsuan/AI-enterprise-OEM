/**
 * Pins the Client service augmentations ahead of Host declarations in the Client
 * typecheck aggregate. Both programs merge `Context` under the same keys; the
 * first declaration wins when the conflicting one sits in a declaration file,
 * so the Client aggregate must load its own `sessions` face before any Host
 * session package declaration reaches the program. Type-only: emits nothing.
 */
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'

/** Referencing the imported type keeps its augmentation module in the program. */
export type ClientAggregateSessionsFace = ISessions
