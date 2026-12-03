/**
 * 命盘 → 给模型看的紧凑文本。
 *
 * 为什么不直接塞 JSON：ZiweiChart 有 8KB、字段名对模型是噪音（brightnessRaw / isMingGong…），
 * 而且 JSON 里没有「这个宫是大限命宫」这类人话。这里按古籍命书的读法重排一遍，
 * 12 宫一次给全，避免模型因看不到某宫而瞎猜。
 */
import { BRANCHES, STEMS } from '../ziwei/constants';
import type { Palace, Star, ZiweiChart } from '../ziwei/types';

const STAR_TYPE_LABEL: Record<Star['type'], string> = {
  major: '主星',
  lucky: '吉星',
  sha: '煞星',
  minor: '辅星',
};

function starLine(s: Star): string {
  const parts = [s.name];
  if (s.brightnessRaw) parts.push(s.brightnessRaw);
  if (s.siHua) parts.push(`化${s.siHua}`);
  return parts.join('');
}

function palaceLine(p: Palace): string {
  const head = `${p.name}（${BRANCHES[p.branch]}宫／${STEMS[p.stem]}）`;
  const stars = p.stars.length
    ? p.stars.map(starLine).join(' ')
    : `空宫（借对宫 ${p.borrowedFromName ?? '—'} 的 ${p.borrowedStars?.join('、') ?? '主星'}）`;
  const marks: string[] = [];
  if (p.isMingGong) marks.push('命宫');
  if (p.isShenGong) marks.push('身宫');
  if (p.daXianAge) marks.push(`大限${p.daXianAge[0]}–${p.daXianAge[1]}岁${p.isCurrentDaXian ? '（现行）' : ''}`);
  if (p.selfSihua?.length) marks.push(`自化：${p.selfSihua.map(s => `${s.starName}化${s.siHua}`).join('、')}`);
  return `· ${head}：${stars}${marks.length ? ` ｜ ${marks.join('，')}` : ''}`;
}

/** 单盘 → 文本 */
export function chartToBrief(chart: ZiweiChart): string {
  const b = chart.birthInfo;
  const l = chart.lunarInfo;
  const genderCn = b.gender === 'male' ? '男' : '女';
  const lunarMonth = `${l.isLeapMonth ? '闰' : ''}${Math.abs(l.lunarMonth)}月`;
  const pillars = l.fourPillars?.join(' ') ?? '—';
  const currentDaxian = chart.daXians[chart.currentDaXianIndex];

  const lines: string[] = [
    `【出生】公历 ${b.year}-${String(b.month).padStart(2, '0')}-${String(b.day).padStart(2, '0')} ${BRANCHES[b.hour]}时（时辰支索引 ${b.hour}）${genderCn}`,
    `【农历】${l.lunarYear} 年 ${lunarMonth}${l.lunarDay} 日 ${BRANCHES[b.hour]}时｜四柱 ${pillars}`,
    `【命盘要素】命宫在${BRANCHES[chart.mingGongBranch]}｜身宫在${BRANCHES[chart.shenGongBranch]}｜${chart.wuxingJuName}｜紫微在${BRANCHES[chart.ziweiPos]}${chart.mingZhu ? `｜命主 ${chart.mingZhu}` : ''}${chart.shenZhu ? `｜身主 ${chart.shenZhu}` : ''}${chart.yinYangGender ? `｜${chart.yinYangGender}` : ''}`,
    `【当下】虚岁 ${chart.currentAge}${
      currentDaxian
        ? `｜现行大限 ${currentDaxian.startAge}–${currentDaxian.endAge} 岁，大限命宫落 ${currentDaxian.palaceName}（${BRANCHES[currentDaxian.palaceBranch]}）`
        : ''
    }`,
    '【十二宫】按地支排列：',
    ...chart.palaces.map(palaceLine),
  ];

  return lines.join('\n');
}

/** 双盘 → 文本（合盘用，两盘各自完整给出，再点明要比较什么） */
export function chartsToBriefPair(chartA: ZiweiChart, chartB: ZiweiChart): string {
  return [
    '===== 甲盘（提问者） =====',
    chartToBrief(chartA),
    '',
    '===== 乙盘（对方） =====',
    chartToBrief(chartB),
  ].join('\n');
}

/** 供日志/调试：这张盘上某颗星落在哪 */
export function findStarPalace(chart: ZiweiChart, starName: string): Palace | undefined {
  return chart.palaces.find(p => p.stars.some(s => s.name === starName));
}

export { STAR_TYPE_LABEL };
