import { TYPE_NAMES } from './engine/index.js';
import { APP_VERSION, RULE_VERSION, HONESTY, clone, summarize } from './recording.js';

export const SEATS = ['你', '右侧对手', '对家（队友）', '左侧对手'];
export const TEAMS = ['你方', '对方'];
export const COACH_BRIEF = `请先看 suboptimal 与「用炸弹」两类，再看 costlier。${HONESTY.join('')}不要依据单场判断水平。none 仅表示未触发机械条件，不表示与参考一致。`;
export const face = c => c.rank === 'SJ' ? '小王' : c.rank === 'BJ' ? '大王' : `${{ S: '♠', H: '♥', D: '♦', C: '♣' }[c.suit]}${c.rank}`;
export const cardsText = cards => cards.map(face).join(' ') || '无';
export function playText(play) {
  if (!play) return '无';
  const wild = play.wildUse?.map(w => `${w.wildId} 作 ${face({ rank: w.asRank, suit: w.asSuit })}`).join('；');
  return `${TYPE_NAMES[play.type]} · ${play.size} 张 · power ${play.power}：${cardsText(play.cards)}${wild ? `（逢人配：${wild}）` : ''}`;
}
export const choiceText = choice => !choice ? '参考暂不可用' : choice.action === 'pass' ? '过牌' : playText(choice.play);
export const resultText = deal => deal.result ? deal.result.map((seat, i) => `${['上游', '二游', '三游', '下游'][i]}：${SEATS[seat]}`).join('；') : '本副尚未结束';
export function tributeText(tribute) {
  if (!tribute) return '无';
  if (tribute.resisted) return `抗贡：进贡方合计持有两张大王，不进贡、不还贡；${SEATS[tribute.leadSeat]}先领出。`;
  return `${tribute.kind === 'double' ? '双贡' : '单贡'}：${tribute.exchanges.map(e => `${SEATS[e.from]} → ${SEATS[e.to]} 进贡 ${face(e.tribute)}；还贡 ${e.returned ? face(e.returned) : '待选择'}${e.returnMode ? `（${e.returnMode}）` : ''}`).join('；')}；${SEATS[tribute.leadSeat]}先领出。`;
}

export function coachReport(record, exportedAt = new Date().toISOString()) {
  return clone({ format: 'guandan-coach-report', schemaVersion: 1, appVersion: record.appVersion || APP_VERSION,
    exportedAt, ruleVersion: record.ruleVersion || RULE_VERSION, coachBrief: COACH_BRIEF,
    summary: { ...summarize(record), id: record.id, startedAt: record.startedAt, updatedAt: record.updatedAt, endedAt: record.endedAt },
    deals: record.deals, decisions: record.decisions });
}
export const exportJSON = (record, exportedAt) => JSON.stringify(coachReport(record, exportedAt), null, 2);

export function exportMarkdown(record, exportedAt) {
  const r = coachReport(record, exportedAt), s = r.summary;
  const lines = ['# 掼蛋-Lab 教练复盘报告', '', `导出时间：${r.exportedAt} · 应用 ${r.appVersion} · 格式 v${r.schemaVersion}`,
    '', `规则：${r.ruleVersion}`, '', r.coachBrief, '', '## 场次摘要', '',
    `- 场次：${s.id}；开始：${s.startedAt}；状态：${s.result}`,
    `- 副数：${s.deals}（已完成 ${s.completedDeals}）；总动作数：${s.totalActions}；你的动作数：${s.yourActions}`,
    `- suboptimal：${s.suboptimal}；costlier：${s.costlier}；你用炸弹：${s.bombs}；你过牌：${s.passes}`,
    '', '## 每副结果', ''];
  for (const d of r.deals) {
    lines.push(`### 第 ${d.deal} 副 · 打 ${d.level}`, '', `${resultText(d)}。首圈由${SEATS[d.leadSeat]}领出。`);
    if (d.upgrade) lines.push(`${TEAMS[d.upgrade.winner]}升 ${d.upgrade.steps} 级：${d.upgrade.beforeLevels[d.upgrade.winner]} → ${d.upgrade.levels[d.upgrade.winner]}。${d.upgrade.passedA ? '已过 A。' : d.upgrade.aMessage}`);
    lines.push(`本副开局贡还：${tributeText(d.tribute)}`, `本副结算后的下一副贡还：${tributeText(d.nextTribute)}`, '', 'AI 动作：', '');
    for (const a of d.actions.filter(a => a.seat !== 0)) lines.push(`- 第 ${a.step} 步 / 第 ${a.round} 圈 · ${SEATS[a.seat]}：${choiceText(a)}；${a.reason}`);
    lines.push('');
  }
  lines.push('## 逐条决策点', '', 'step 为整场递增动作号；dealStep 为副内动作号。用时从上一次你的动作结束计起（首手从开场），包含等待其他席位和副间处理。',
    '', '合法出法按引擎模板给代表实体，不穷举等价实体组合；实际选择、偏离依据、参考优先，其后为引擎顺序。最多保存前 30 条，判定使用截断前全集。', '');
  for (const d of r.decisions) {
    lines.push(`### 第 ${d.deal} 副 · 第 ${d.round} 圈 · 第 ${d.step} 步（副内 ${d.dealStep}）`, '',
      `- 级牌：${d.level}；用时：${d.elapsedMs} ms`,
      `- 手牌：${cardsText(d.handBefore)}`,
      `- 三家剩牌：${d.countsBefore.map(c => `${SEATS[c.seat]} ${c.count}`).join('；')}`,
      `- 最大牌：${d.maximum ? `${SEATS[d.maximum.seat]} · ${playText(d.maximum)}` : '无，由你领出'}`,
      `- 你的选择：${choiceText(d.chosen)}`, `- 参考选择：${choiceText(d.reference)}；${d.reference?.reason || '未提供参考'}`,
      `- 偏离：${d.deviation}；${d.deviationDetail}`,
      `- 合法出法：共 ${d.legalMovesTotal} 条，保存 ${d.legalMoves.length} 条${d.legalMovesTruncated ? '（已截断）' : ''}`, '');
    for (const p of d.legalMoves) lines.push(`  - ${playText(p)}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function downloadReport(record, format) {
  const markdown = format === 'markdown';
  const blob = new Blob([markdown ? exportMarkdown(record) : exportJSON(record)], { type: markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url;
  link.download = `guandan-${record.startedAt.replace(/[:.]/g, '-')}.${markdown ? 'md' : 'json'}`;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
