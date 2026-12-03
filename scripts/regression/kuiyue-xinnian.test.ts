/**
 * 防再犯：辛年天魁天钺不得对调。
 *
 * 2026-05 曾按一张「金标准盘」截图把辛年魁钺搬宫（天魁寅/天钺午），与古诀相反：
 *   〈紫微斗数全书〉「六辛逢马虎」= 天魁午、天钺寅；八字阳贵午、阴贵寅亦同。
 * 2026-12 回退搬宫逻辑，本测试钉住三件事：
 *   1) 十天干魁钺落宫 = 古诀表（子起 0）；
 *   2) 辛年不得再出现对调（1991-05-21 亥时男：命宫在午，天魁应在命宫）；
 *   3) generateChart 的流派与参考年必须走参数，不得污染进程级默认值。
 */
import assert from 'node:assert/strict';
import {
  generateChart,
  getDefaultBrightnessSchool,
  type GenerateChartOptions,
} from '../../lib/ziwei/algorithm';
import { BRANCHES } from '../../lib/ziwei/constants';
import type { BirthInfo } from '../../lib/ziwei/types';

// 古诀：甲戊庚牛羊、乙己鼠猴乡、丙丁猪鸡位、壬癸兔蛇藏、六辛逢马虎
// [天魁, 天钺]，子=0
const KUI_YUE_BY_STEM: Record<string, [number, number]> = {
  甲: [1, 7], 乙: [0, 8], 丙: [11, 9], 丁: [11, 9], 戊: [1, 7],
  己: [0, 8], 庚: [1, 7], 辛: [6, 2], 壬: [3, 5], 癸: [3, 5],
};

function starBranch(chart: ReturnType<typeof generateChart>, name: string): number {
  const hits = chart.palaces.filter(p => p.stars.some(s => s.name === name));
  assert.equal(hits.length, 1, `${name} 应恰好出现一次，实际 ${hits.length} 次`);
  return hits[0].branch;
}

// ── 1) 十天干魁钺落宫 ─────────────────────────────────────────────
// 取年中日期（避开春节换年边界），年份 1984–1993 依次为 甲…癸
for (let i = 0; i < 10; i++) {
  const year = 1984 + i;
  const stem = Object.keys(KUI_YUE_BY_STEM)[i];
  const info: BirthInfo = { year, month: 6, day: 15, hour: 4, gender: 'male' };
  const chart = generateChart(info, { asOfYear: 2026 });
  const [kui, yue] = KUI_YUE_BY_STEM[stem];
  assert.equal(
    starBranch(chart, '天魁'), kui,
    `${year}（${stem}年）天魁应在${BRANCHES[kui]}，实际${BRANCHES[starBranch(chart, '天魁')]}`,
  );
  assert.equal(
    starBranch(chart, '天钺'), yue,
    `${year}（${stem}年）天钺应在${BRANCHES[yue]}，实际${BRANCHES[starBranch(chart, '天钺')]}`,
  );
}

// ── 2) 辛年回归用例：命宫在午，天魁坐命 ─────────────────────────
const xin = generateChart({ year: 1991, month: 5, day: 21, hour: 11, gender: 'male' }, { asOfYear: 2026 });
assert.equal(xin.lunarInfo.yearStem, 7, '1991-05-21 应为辛年（农历年干索引 7）');
assert.equal(xin.mingGongBranch, 6, '1991-05-21 亥时男命宫应在午');
assert.equal(starBranch(xin, '天魁'), 6, '辛年天魁应在午（命宫），不得被搬到寅');
assert.equal(starBranch(xin, '天钺'), 2, '辛年天钺应在寅，不得被搬到午');

// ── 3) 流派与参考年走参数，不污染全局 ───────────────────────────
const info: BirthInfo = { year: 1990, month: 6, day: 15, hour: 4, gender: 'male' };
const snapshot = (opts?: GenerateChartOptions) => {
  const chart = generateChart(info, opts);
  return chart.palaces.flatMap(p => p.stars
    .filter(s => s.brightnessRaw)
    .map(s => `${s.name}@${p.branch}:${s.brightnessRaw}`)).join('|');
};

assert.equal(getDefaultBrightnessSchool(), 'QS', '进程级默认流派应保持斗数全书');

const qs = snapshot({ brightnessSchool: 'QS' });
const xd2 = snapshot({ brightnessSchool: 'XD2' });
const after = snapshot();

assert.notEqual(qs, xd2, 'QS 与 XD2 应给出不同亮度，否则参数没生效');
assert.equal(after, qs, 'per-call 流派不得泄漏到下一次调用（旧实现会串）');
assert.equal(getDefaultBrightnessSchool(), 'QS', 'per-call 流派不得改动进程级默认值');

// ── 4) asOfYear：跨天可复现 ────────────────────────────────────
const a = generateChart(info, { asOfYear: 2026 });
const b = generateChart(info, { asOfYear: 2026 });
assert.equal(a.currentAge, 2026 - 1990 + 1, 'asOfYear 应给出虚岁 37');
assert.equal(a.currentAge, b.currentAge);
assert.equal(a.currentDaXianIndex, b.currentDaXianIndex);

console.log('✓ 魁钺十天干=古诀、辛年不搬宫、per-call 流派不串、asOfYear 可复现');
