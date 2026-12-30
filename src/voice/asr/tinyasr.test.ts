import { describe, expect, it } from 'vitest';
import { wordsToText } from './tinyasr';

describe('wordsToText', () => {
  it('dấu cách giữa các từ, trừ từ join; xuống dòng thành dấu cách', () => {
    expect(
      wordsToText([{ text: 'Bàn' }, { text: 'số' }, { text: '5,' }, { text: '\n' }, { text: 'hai' }, { text: 'xôi', join: true }]),
    ).toBe('Bàn số 5, haixôi');
    expect(wordsToText([])).toBe('');
  });
});
