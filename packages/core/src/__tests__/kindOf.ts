// テスト用: 効果の種類の名前。名前のある timed（状態の付与）を state と書き分ける
import { isStateGrant, type SkillEffect } from '../skills/types.ts';

export const kindOf = (e: SkillEffect): string => (isStateGrant(e) ? 'state' : e.kind);
