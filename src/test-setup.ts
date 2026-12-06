import 'fake-indexeddb/auto';
import { afterEach } from 'vitest';
import { forgetLoadedImages } from '@/app/loadedImages';

afterEach(() => forgetLoadedImages());
