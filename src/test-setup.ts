import 'fake-indexeddb/auto';
import { afterEach } from 'vitest';
import { forgetLoadedImages } from '@/app/loadedImages';

afterEach(() => forgetLoadedImages());

// jsdom không phát được âm thanh (log "Not implemented"): âm báo ở quầy (`app/sound.ts`) im lặng trong test.
if (typeof HTMLMediaElement !== 'undefined') HTMLMediaElement.prototype.play = () => Promise.resolve();
