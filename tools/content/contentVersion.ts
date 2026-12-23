import { createHash } from 'node:crypto';
import { contentFingerprint, type TestDefinition } from '../../src/domain/testDefinition';

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/**
 * Jediný výpočet `contentVersion`: hash kanonického popisu obsahu (viz `contentFingerprint`)
 * a bajtů obrázků v pořadí otázek. Používá ho publikace i validátor, takže ručně upravený
 * `test.json` s jinými otázkami nebo obrázky nemůže zdědit platný klíč.
 */
export function computeContentVersion(
  test: TestDefinition,
  imageBytesInQuestionOrder: Buffer[],
): string {
  const images = imageBytesInQuestionOrder.map((bytes) => sha256(bytes)).join('');
  return sha256(`${contentFingerprint(test)}|${images}`).slice(0, 16);
}
