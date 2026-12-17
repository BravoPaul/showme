// 起号心法排期引擎 & 活人滤镜口语润色校验

export function detectLifecycleStage(followers = 0) {
  if (followers < 500) return 'cold_start';
  if (followers < 5000) return 'growth';
  return 'monetization';
}

export function runRedTeamCheck(text, methodology, orgForbiddenWords = []) {
  const issues = [];
  let fixedText = text || '';

  const allBanned = Array.from(
    new Set([...(methodology.bannedWords || []), ...(orgForbiddenWords || [])])
  );

  for (const word of allBanned) {
    if (word && fixedText.includes(word)) {
      const lexMatch = (methodology.lexicon || []).find((l) => l.badPrWord === word);
      const suggestion = lexMatch ? lexMatch.humanReplacements[0] : '删掉或换成口语大白话';
      issues.push({
        type: 'banned_word',
        severity: 'high',
        word,
        message: `检测到僵硬套话或敏感词「${word}」`,
        suggestion,
      });
      if (lexMatch && lexMatch.humanReplacements[0]) {
        fixedText = fixedText.split(word).join(lexMatch.humanReplacements[0]);
      } else {
        fixedText = fixedText.split(word).join('');
      }
    }
  }

  for (const item of methodology.lexicon || []) {
    if (item.badPrWord && fixedText.includes(item.badPrWord)) {
      const already = issues.some((i) => i.word === item.badPrWord);
      if (!already) {
        const replacement = item.humanReplacements[0] || '';
        issues.push({
          type: 'pr_lexicon',
          severity: 'medium',
          word: item.badPrWord,
          message: `检测到书面宣传语「${item.badPrWord}」`,
          suggestion: `建议换成大白话：「${replacement}」`,
        });
        if (replacement) {
          fixedText = fixedText.split(item.badPrWord).join(replacement);
        }
      }
    }
  }

  const paragraphs = fixedText.split('\n').filter((p) => p.trim().length > 0);
  const longParagraphs = paragraphs.filter((p) => p.length > 95);
  if (longParagraphs.length > 0) {
    issues.push({
      type: 'pacing',
      severity: 'medium',
      word: '长段落',
      message: `有 ${longParagraphs.length} 处段落偏长，读起来不够轻松`,
      suggestion: '已自动拆成短句换行',
    });
    fixedText = fixedText
      .split('\n')
      .map((line) => (line.length > 95 ? line.replace(/，/g, ' ').replace(/。/g, '\n') : line))
      .join('\n');
  }

  const emojiMatches = fixedText.match(/[\u{1F300}-\u{1FAFF}]/gu) || [];
  if (emojiMatches.length > 4) {
    issues.push({
      type: 'emoji',
      severity: 'low',
      word: `表情(${emojiMatches.length}个)`,
      message: `表情符号偏多（${emojiMatches.length}个），容易显得刻意`,
      suggestion: '建议控制在 0~2 个',
    });
  }

  const penalty = issues.reduce(
    (acc, item) => acc + (item.severity === 'high' ? 14 : item.severity === 'medium' ? 7 : 3),
    0
  );
  const humanScore = Math.max(55, Math.min(99, 98 - penalty));

  return {
    passed: issues.filter((i) => i.severity === 'high').length === 0,
    humanScore,
    issues,
    autoFixedText: fixedText.trim(),
  };
}

export function compileTasksForCreator(creator, orgStrategy, methodology, count = 3) {
  const stage = detectLifecycleStage(creator.xhsFollowers);
  const playbook =
    (methodology.lifecyclePlaybooks || []).find((p) => p.stage === stage) ||
    methodology.lifecyclePlaybooks[0];

  const isDemoAccount = creator.accountType === 'platform_ai';

  let enabledArchetypes = (methodology.archetypes || []).filter((a) => a.enabled);
  if (isDemoAccount) {
    enabledArchetypes = enabledArchetypes.filter((a) => !a.requiresMaterial);
  }

  const preferredIds = playbook?.preferredArchetypes || [];

  const ranked = [...enabledArchetypes].sort((a, b) => {
    const aPref = preferredIds.includes(a.id) ? 15 : 0;
    const bPref = preferredIds.includes(b.id) ? 15 : 0;
    return b.weightScore + bPref - (a.weightScore + aPref);
  });

  const selected = ranked.slice(0, Math.min(count, ranked.length));
  const dayLabels = [
    { dayShort: '排期·第1天', dateLabel: '明天 18:30 推荐发文' },
    { dayShort: '排期·第2天', dateLabel: '后天 12:15 午休高峰' },
    { dayShort: '排期·第3天', dateLabel: '第 3 天 20:00 晚间档' },
  ];

  const mainMemory = creator.memories?.[0]?.content || `${creator.roleTitle}的真实日常`;
  const seoPool =
    creator.accountType === 'org_member' && orgStrategy?.seoKeywords?.length
      ? orgStrategy.seoKeywords
      : ['油痘肌精简护肤', '成分党避坑', '敏肌修护'];
  const primaryKw = seoPool[0] || '油痘肌精简护肤';
  const secondaryKw = seoPool[1] || '成分党避坑';

  const themes = ['rose', 'indigo', 'emerald', 'amber'];

  return selected.map((arch, idx) => {
    const slot = dayLabels[idx] || { dayShort: `排期·D${idx + 1}`, dateLabel: `第 ${idx + 1} 天 19:00` };
    const isMaterial = !isDemoAccount && Boolean(arch.requiresMaterial);

    const compiledBody = buildHumanVoiceDraft(arch, creator, mainMemory, primaryKw);
    const filterResult = runRedTeamCheck(compiledBody, methodology, orgStrategy?.forbiddenWords);

    return {
      id: `t-comp-${Date.now()}-${idx}`,
      creatorId: creator.id,
      archetypeId: arch.id,
      lifecycleStage: stage,
      dateLabel: isDemoAccount ? `${slot.dateLabel} · 智能辅助排期` : slot.dateLabel,
      dayShort: slot.dayShort,
      title: isDemoAccount
        ? `【示范排期】围绕 #${primaryKw} 准备「${arch.name}」`
        : isMaterial
          ? `【灵感投喂】拍 1 张随手素材，完成「${arch.name}」`
          : `【助理直出】围绕 #${primaryKw} 写好「${arch.name}」`,
      generationMode: isMaterial ? 'material_task' : 'ai_auto',
      status: isMaterial ? 'pending_input' : 'draft_ready',
      methodologyTag: arch.name,
      promptForUser: isMaterial
        ? arch.materialPromptTemplate ||
          `随手拍 1 张真实场景照片，写 1 句你最想吐槽或分享的大实话。`
        : undefined,
      sampleUserInput: isMaterial
        ? `今天围绕「${primaryKw}」实测了一轮，说句大实话，包装一般但料体确实老实，不过大干皮或敏感肌还是先局部试。`
        : undefined,
      memoryGain: isMaterial
        ? `记住你的新观点：在「${arch.name}」中分享了关于 #${primaryKw} 的一手体验`
        : undefined,
      draft: {
        strategyNote: isDemoAccount
          ? `自营示范号自动套用「${arch.name}」心法模板（需编辑部审核确认）。`
          : `按你当前「${playbook?.label || '成长阶段'}」自动匹配「${arch.name}」：${arch.hookPattern}`,
        title: buildTitle(arch, primaryKw, creator.name),
        alternativeTitles: [
          buildTitle(arch, primaryKw, creator.name),
          `无广开麦！关于${primaryKw} 说句大实话`,
          `${creator.name}实测：${primaryKw}别再踩这些坑了`,
        ],
        coverHeadline: buildCoverHeadline(arch, primaryKw),
        coverSubline: arch.coverStyle,
        coverTheme: themes[idx % themes.length],
        body: filterResult.autoFixedText,
        tags: [`#${primaryKw}`, `#${secondaryKw}`, '#成分党避坑', '#真实体验'],
        methodologyName: `${arch.name}（${methodology.version}）`,
        humanScore: filterResult.humanScore,
        seoScore: 92 + (idx % 5),
        commentReplies: [
          { question: '我是混油皮敏感肌能直接用吗？', reply: '出油多不多？脆皮先局部建立耐受' },
          { question: '求具体名字！是不是广告呀', reply: '无广== 先看清楚不适合人群再买' },
          { question: '用了两天感觉泛红刺痛怎么办', reply: '立刻停掉！严重直接去医院！！！！' },
        ],
      },
    };
  });
}

function buildTitle(arch, kw, creatorName) {
  if (arch.id === 'arch-quit') return `说说你 为什么不买那些网红${kw}爆款了`;
  if (arch.id === 'arch-qa') return `${kw}全家桶有问必答 我真的权威！`;
  if (arch.id === 'arch-noad') return `无广开麦！${kw}这几款怎么选（附省流总结）`;
  if (arch.id === 'arch-discuss') return `到底谁在说这款${kw}好用 站出来!!!`;
  if (arch.id === 'arch-truth') return `顶锅盖说句大实话：${kw}别盲目跟风`;
  if (arch.id === 'arch-contrast') return `包装土到离谱 但${kw}我是真离不开`;
  if (arch.id === 'arch-skin') return `原相机实拍｜坚持${kw}半年 这样算可以吗？`;
  return `${creatorName}省流版：${kw}精简3步就够了`;
}

function buildCoverHeadline(arch, kw) {
  if (arch.id === 'arch-quit') return `说说你 / 为什么不买 / 网红${kw.slice(0, 4)}了`;
  if (arch.id === 'arch-qa') return `${kw.slice(0, 5)}全家桶 / 有问必答 / 我真的权威`;
  if (arch.id === 'arch-discuss') return `${kw.slice(0, 5)} / 真的好用吗 / ??????`;
  return `${kw.slice(0, 6)} / 无广开麦 / 大实话`;
}

function buildHumanVoiceDraft(arch, creator, mainMemory, kw) {
  if (arch.id === 'arch-qa') {
    return `全线我都用过\n没有人比我更全了 品牌老板除外\n最好用的那瓶已经空瓶扔掉了。。所以图里没有\n\n关于「${kw}」直接报你的肤质和预算\n我挨个回复 绝不端着`;
  }
  if (arch.id === 'arch-quit') {
    return `以前围绕「${kw}」我也疯狂囤过一堆爆款。。。\n然后某一天突然下头了\n\n有的黏糊糊不透气 有的香精味重到上头\n买回来除了保湿基本无事发生==\n\n结合我自己的经历（${mainMemory.slice(0, 28)}）\n现在只留 2~3 瓶老实人单品\n\n后面慢慢脱坑了\n你呢`;
  }
  if (arch.id === 'arch-discuss') {
    return `对不起 顶锅盖问一句\n最近全网都在吹的「${kw}」到底有没有传的那么牛啊？？？\n\n市面上热门款我基本都试过 除了保湿基本无事发生...\n看评论区两极分化特别严重\n\n想听纯纯的真实体验！\n敏感肌到底会不会翻车啊\n\n——\n买了 等我用几天回来补充`;
  }
  return `无广！开麦！！\n很多姐妹关于「${kw}」老是整不明白怎么选\n作为${creator.roleTitle} 说几句大实话\n\n1: 别信那些天花乱坠的宣传词 很多可替代性太强了\n2: 肤感黏糊糊、洗完拔干的直接绕路走\n❗敏感肌/脆皮期你还是躲远点 别盲目上猛药\n\n省流总结：\n耐受油皮：水感清爽控油路线\n脆皮油痘肌：精简消火 把屏障养厚实再说\n大干皮：别抄油皮作业\n\n👇 评论区报一下你现在用的搭配 我抽空帮你们看`;
}

export function extractViralInsights(title, content, methodology) {
  const shortLines = (content || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && l.length <= 24);

  const extractedHook = shortLines[0] || title || '先抛反差疑问再留缺口';
  const endingHook = shortLines[shortLines.length - 1] || '评论区聊聊 / 你呢';

  const hasQuitTone = /下头|脱坑|不买|避雷|踩雷/.test(content + title);
  const hasQaTone = /有问必答|全家桶|权威/.test(content + title);
  const matchedArchetypeId = hasQuitTone
    ? 'arch-quit'
    : hasQaTone
      ? 'arch-qa'
      : 'arch-noad';

  const matchedArchetype = (methodology.archetypes || []).find(
    (a) => a.id === matchedArchetypeId
  );

  return {
    matchedArchetypeId,
    matchedArchetypeName: matchedArchetype?.name || '无广开麦选型',
    extractedHook,
    endingHook,
    suggestedWeightBoost: 2,
    summary: `从爆文《${title || '未命名笔记'}》提炼出开头钩子「${extractedHook}」与结尾留白「${endingHook}」，已将「${matchedArchetype?.name || '对应心法'}」推荐权重 +2`,
  };
}
