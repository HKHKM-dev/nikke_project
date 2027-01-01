// シン：スウィフトバニー（405）の定義（V-1038）の Lv ごとの解決値
import { describe, expect, it } from 'vitest';
import { characterOf, rawDefinition } from '../../__tests__/data.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { MAX_SKILL_LEVELS, resolveTimed, type SkillLevels } from '../resolve.ts';
import { staticStatesOf } from '../types.ts';

const character = characterOf(405);
const definition = parseSkillDefinition(rawDefinition(405));
const timedAt = (levels: SkillLevels) => resolveTimed(definition, character, levels);
const UPS = ['attack', 'normalAttackDamage', 'chargeDamage', 'critRate', 'critDamage'];

describe('シン：スウィフトバニーの定義', () => {
  it('has Bunny Mode: Stance as a static state', () => {
    expect(staticStatesOf(definition)).toEqual(['bunnyModeStance']);
  });

  it.each([
    [MAX_SKILL_LEVELS, [0.1535, 1, 0.5212, 0.3514, 0.7512, 1.1]],
    [{ skill1: 1, skill2: 1, burst: 1 }, [0.0907, 0.5909, 0.308, 0.2076, 0.4439, 0.65]],
  ] as const)('takes the ups of %o from the description', (levels, expected) => {
    const ups = timedAt(levels).filter((t) => UPS.includes(t.stat));
    expect(ups.map((t) => t.stat)).toEqual([...UPS, 'attack']);
    expected.forEach((v, i) => expect(ups[i]!.value).toBeCloseTo(v, 12));
  });

  it('makes Swift Carrot a change of 73.22% with a fixed 0.5 s charge and 300% full charge (Lv10)', () => {
    const [carrot, ...rest] = timedAt(MAX_SKILL_LEVELS).filter((t) => t.stat === 'weapon');
    expect(rest).toEqual([]);
    expect(carrot!.weapon!.shot).toMatchObject({ chargeTime: 0.5, fullChargeDamage: 3, damage: 7322 });
    expect(carrot!.weapon).toMatchObject({ fixedChargeTime: true, infiniteAmmo: true, chargeReleaseFrames: 0 });
  });
});
