// Stage 7: 射撃場の録画（0018〜0022、2026-09-22 撮影・3 分モード・自動バースト ON）に対する動的サイクルの回帰テスト。
// 実測は tools/captures/gauge.ts で BURST バーを読んだ値（plan/verification.md Stage 7 節）。
//
// 確定していること（厳しく固定する）:
//   - III が 1 体・全員 CT 40 秒の編成は、フルバーストが 180 秒で 5 回・40 秒周期（録画 0018〜0021）
//   - III がいない編成はフルバーストせず、II の後 約 10 秒でチェーンが切れてゲージが 0 に戻る（録画 0022）
// Stage 21-B: 秒はゲーム内の秒（1 フレーム 0.017 秒）。CT 40 秒は 2,352f。録画 0019 のフルバーストの入りは 2,376〜2,377f おき
// （V-0003。フルバーストの入りでゲームが止まる約 22f（C-0069・C-0070）はモデルに無い）
// ゲージ量は単騎の録画 13 本（2026-09-23）で較正した（SG_PELLET_GAUGE_HIT_RATE = 0.75、フルチャージ倍率は操作キャラだけ）。
// V-0028 で、1 発は CDN の値そのまま（C-0083。Stage 7 の ×1.2 は BURST バーの表示の縮尺だった）にし、1 回目の満タンの実測を
// 表示の 99.1% から本当の満タン（バーが消えて I のアイコンが出る）に、起点を総ダメージの HUD が最初に増えたフレームに直した
// （表示の最初の 1px は本当の約 12.6% なので、バーが最初に増えたフレームは起点にならない。C-0084）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planDynamicSchedule } from '../sim/burst/dynamic.ts';
import { summarizeSchedule } from '../sim/burst/schedule.ts';
import { computeCadence } from '../sim/cadence.ts';
import { gameSecondsToFrames } from '../time.ts';
import type { CharacterData } from '../types.ts';

function load(id: number): { character: CharacterData } {
  const path = new URL(`../../data/characters/${id}.json`, import.meta.url);
  return { character: JSON.parse(readFileSync(path, 'utf8')) as CharacterData };
}

const FRAMES = gameSecondsToFrames(180);
/** 1 回目の満タンまでの許容幅（フレーム） */
const FIRST_FILL_TOLERANCE = 40;

type Recording = {
  name: string;
  ids: number[];
  /** 操作キャラの枠（録画で照準画面が出ていたニケ。18〜21 は III） */
  controlledSlot: number;
  /** 総ダメージが最初に増えてから本当の満タンまで（実測、フレーム。観測値 0018-10・0019-09・0021-07） */
  measuredFirstFill: number;
};

// エーテル（I・SG）+ デルタ（II・SR）+ III。録画 0020（マナ）は S2 の「バーストゲージのチャージ速度▲」が
// 戦闘開始から乗っている。この表はスキル定義を読まない planDynamicSchedule を直接呼ぶので、マナの満タンまでの時間は
// Stage 8 でゲージ速度を入れた __tests__/stage8Team.test.ts（録画 0020: 予測 270f / 実測 267f）で見る
const WITH_III: Recording[] = [
  { name: '録画 0018（ラピ III）', ids: [291, 20, 10], controlledSlot: 2, measuredFirstFill: 515 },
  { name: '録画 0019（ノワール III）', ids: [291, 20, 271], controlledSlot: 2, measuredFirstFill: 314 },
  { name: '録画 0021（クイーン（真） III）', ids: [291, 20, 870], controlledSlot: 2, measuredFirstFill: 544 },
];

/** 最初の射撃のフレーム（録画側の「最初にゲージが増えたフレーム」に対応させる） */
function firstShotFrame(slots: { character: CharacterData }[]): number {
  return Math.min(...slots.map((s) => computeCadence(s.character.shot).firstShotFrames));
}

describe('録画 0018〜0021: III 1 体・CT 40 秒の編成', () => {
  for (const rec of WITH_III) {
    describe(rec.name, () => {
      const slots = rec.ids.map(load);
      const schedule = planDynamicSchedule(slots, FRAMES, undefined, undefined, rec.controlledSlot);
      const summary = summarizeSchedule(schedule, FRAMES);

      it('full-bursts 5 times in 180 s, 40 s apart', () => {
        expect(summary.fullBursts).toBe(5);
        const starts = schedule.fullBurstWindows.map((w) => w.start);
        for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBe(gameSecondsToFrames(40));
        expect(summary.chainTimeouts).toBe(0);
        // Stage 22-C: 操作キャラの 1 発目が構え 12f ぶん遅れ、録画 0018・0021 は 5 回目が 180 秒で切れる。切れるのは最後の 1 回だけ
        const lengths = schedule.fullBurstWindows.map((w) => Math.min(w.end, FRAMES) - w.start);
        expect(lengths.slice(0, 4)).toEqual(Array(4).fill(gameSecondsToFrames(10)));
        expect(summary.fullBurstUptime).toBeCloseTo(lengths.reduce((a, b) => a + b, 0) / FRAMES, 12);
      });

      it('fires I → II → III in slot order every cycle', () => {
        expect(schedule.activations.map((a) => a.slotIndex)).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]);
      });

      it(`fills the first gauge within ±${FIRST_FILL_TOLERANCE}f of the recording`, () => {
        const predicted = schedule.gaugeFullFrames[0]! - firstShotFrame(slots);
        expect(Math.abs(predicted - rec.measuredFirstFill)).toBeLessThanOrEqual(FIRST_FILL_TOLERANCE);
      });
    });
  }

  it('録画 0020（マナ III）も回数と周期は同じ（ゲージ速度バフは CT 律速なので効かない）', () => {
    const schedule = planDynamicSchedule([291, 20, 290].map(load), FRAMES, undefined, undefined, 2);
    expect(summarizeSchedule(schedule, FRAMES).fullBursts).toBe(5);
  });
});

describe('録画 0022: エマ：TU（I）+ デルタ（II）、III なし', () => {
  const slots = [93, 20].map(load);
  // 操作キャラはデルタ（照準画面に CHARGE / BURST 250% が出ている）
  const schedule = planDynamicSchedule(slots, FRAMES, undefined, undefined, 1);

  it('fills much more slowly when nobody is controlled (the full-charge ratio is lost on the AI SR)', () => {
    const ai = planDynamicSchedule(slots, FRAMES);
    expect(ai.gaugeFullFrames[0]!).toBeGreaterThan(schedule.gaugeFullFrames[0]! + 100);
  });

  it('never full-bursts and the chain keeps timing out after II', () => {
    expect(schedule.fullBurstWindows).toEqual([]);
    expect(schedule.chainTimeouts.length).toBeGreaterThanOrEqual(3);
    // 最後の発動（II）から 10 秒後に切れる
    const first = schedule.chainTimeouts[0]!;
    const lastUse = Math.max(...schedule.activations.filter((a) => a.frame < first).map((a) => a.frame));
    expect(first - lastUse).toBe(gameSecondsToFrames(10));
  });

  // 実測は観測値 0022-02
  it(`fills the first gauge within ±${FIRST_FILL_TOLERANCE}f of the recording`, () => {
    const predicted = schedule.gaugeFullFrames[0]! - firstShotFrame(slots);
    expect(Math.abs(predicted - 446)).toBeLessThanOrEqual(FIRST_FILL_TOLERANCE);
  });
});
