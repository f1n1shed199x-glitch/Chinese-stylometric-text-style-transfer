import type {
  QuantitativeMetrics,
  SceneExemplar,
  SceneType,
  StyleIntensity,
  StyleProfile,
} from '../types/stylometry';

const SCENE_NAME_ZH: Record<SceneType, string> = {
  narration: '叙述推进',
  dialogue: '人物对话',
  scenery: '景物环境',
  psychology: '心理活动',
  action: '动作描写',
};

const INTENSITY_DIRECTIVES: Record<
  StyleIntensity,
  { label: string; rules: string[] }
> = {
  light: {
    label: '轻度润色（微调声腔与虚词）',
    rules: [
      '以自然意群为微调单位，基本保留原段叙事骨架与信息顺序。',
      '重点替换虚词搭配、调整标点停顿节奏与用词雅俗度，让语感向目标作家靠拢。',
      '严禁增删事实细节、人物台词核心意图或改变叙事视角。',
    ],
  },
  standard: {
    label: '标准迁移（意群级重构）',
    rules: [
      '严格以「意群（完整语义节拍）」而非单个句子作为改写颗粒度，严禁机械逐句直译或强行维持 1:1 句数一致。',
      '可根据目标作家的整句与分句长度特征，将原文碎句合并为绵长周期句，或将冗长平铺句拆分为冷峻短句，使节奏呼吸真正贴合目标文风。',
      '在重构句法与意象笔触的同时，100% 保留原文所有事件、人物关系、动作顺序与逻辑因果，不得遗漏或编造事实。',
    ],
  },
  deep: {
    label: '深度仿写（全意群重塑）',
    rules: [
      '彻底以目标作家的叙事眼光、美学气质与语气声腔，按「意群块」通篇重写。',
      '允许大跨度重排意群内的语序与句法结构，并适度补充高度贴合原意与目标文风的感官细节、神态烘托或叙事留白。',
      '严禁编造新情节、改变事件因果或扭曲人物立场与事实结局。',
    ],
  },
};

/**
 * Automatically translate significant Z-score deviations (|Z| >= 1.2)
 * into concrete Chinese literary writing constraints.
 */
export function translateZScoresToRules(metrics: QuantitativeMetrics): string[] {
  const z = metrics.zScores;
  const rules: string[] = [];

  if (z.sentenceLenMean <= -1.2) {
    rules.push(
      `【整句紧凑（Z=${z.sentenceLenMean.toFixed(2)}）】目标整句均长仅约 ${metrics.sentenceLenMean.toFixed(1)} 字；请将冗长复合句按意群拆分为干脆利落的短句，及时句号落脚。`,
    );
  } else if (z.sentenceLenMean >= 1.2) {
    rules.push(
      `【整句绵长（Z=+${z.sentenceLenMean.toFixed(2)}）】目标整句均长高达约 ${metrics.sentenceLenMean.toFixed(1)} 字；可将相邻的琐碎短意群整合为层次递进的长周期句，铺陈绵延文气。`,
    );
  }

  if (z.clauseLenMean <= -1.2) {
    rules.push(
      `【意合短分句（Z=${z.clauseLenMean.toFixed(2)}）】目标分句均长仅 ${metrics.clauseLenMean.toFixed(1)} 字；善用逗号、分号切分短促意合分句，避免动辄二十字以上的一口气长定语。`,
    );
  } else if (z.clauseLenMean >= 1.2) {
    rules.push(
      `【舒展长分句（Z=+${z.clauseLenMean.toFixed(2)}）】目标分句均长约 ${metrics.clauseLenMean.toFixed(1)} 字；分句内部允许展开细腻的状语与修饰成分，保持呼吸舒缓。`,
    );
  }

  if (z.sentenceLenStd >= 1.2) {
    rules.push(
      `【长短错落强起伏（Z=+${z.sentenceLenStd.toFixed(2)}）】目标句长标准差达 ${metrics.sentenceLenStd.toFixed(1)} 字；叙事中刻意交错使用长铺陈句与极短断言句，制造鲜明节奏落差。`,
    );
  } else if (z.sentenceLenStd <= -1.2) {
    rules.push(
      `【句长平稳匀称（Z=${z.sentenceLenStd.toFixed(2)}）】目标句长波动克制（标准差 ${metrics.sentenceLenStd.toFixed(1)} 字）；各句篇幅保持相对均匀，避免突兀的碎句跳跃。`,
    );
  }

  if (z.dePer1k <= -1.2) {
    rules.push(
      `【严控“的”字密度（Z=${z.dePer1k.toFixed(2)}）】目标“的”字仅 ${(metrics.functionWordFreq['的'] ?? 0).toFixed(1)} 次/千字；大幅削减链式“的”字定语，改用动词直写、名词并置或凝练修饰。`,
    );
  } else if (z.dePer1k >= 1.2) {
    rules.push(
      `【充沛“的”字定语（Z=+${z.dePer1k.toFixed(2)}）】目标“的”字达 ${(metrics.functionWordFreq['的'] ?? 0).toFixed(1)} 次/千字；可自然保留细腻的定语修饰与欧化/抒情描摹质感。`,
    );
  }

  if (z.lePer1k <= -1.2) {
    rules.push(
      `【克制“了”字使用（Z=${z.lePer1k.toFixed(2)}）】目标“了”字仅 ${(metrics.functionWordFreq['了'] ?? 0).toFixed(1)} 次/千字；减少流水账式“……了，……了”，多以白描或书面虚词衔接动作。`,
    );
  } else if (z.lePer1k >= 1.2) {
    rules.push(
      `【顺畅“了”字推进（Z=+${z.lePer1k.toFixed(2)}）】目标“了”字频次偏高（${(metrics.functionWordFreq['了'] ?? 0).toFixed(1)} 次/千字）；适当借助“了”字体现事件完成感与自然白话流势。`,
    );
  }

  if (z.archaicWordPer1k >= 1.2 || z.monosyllabicWordRatio >= 1.2) {
    rules.push(
      `【文白夹杂 / 凝练单音词】目标文言密度 ${metrics.archaicWordPer1k.toFixed(1)} 次/千字，单音节词占比 ${(metrics.monosyllabicWordRatio * 100).toFixed(1)}%；可自然融入“便、竟、遂、亦、颇、然、之”等书面虚词与凝练单字动词，切忌过度现代口水化。`,
    );
  } else if (z.archaicWordPer1k <= -1.2 || z.monosyllabicWordRatio <= -1.2) {
    rules.push(
      `【纯粹现代白话】目标文言成分极少（${metrics.archaicWordPer1k.toFixed(1)} 次/千字）；坚持地道流畅的现代书面或口语词汇，避免夹杂生硬的“之乎者也”或半文言词。`,
    );
  }

  if (z.fourCharIdiomPer1k >= 1.2) {
    rules.push(
      `【善用四字格（Z=+${z.fourCharIdiomPer1k.toFixed(2)}）】目标四字格密度达 ${metrics.fourCharIdiomPer1k.toFixed(1)} 次/千字；在景物、气势或动作凝练处恰当嵌入贴切的四字短语与成语。`,
    );
  } else if (z.fourCharIdiomPer1k <= -1.2) {
    rules.push(
      `【少用陈旧成语（Z=${z.fourCharIdiomPer1k.toFixed(2)}）】目标四字格极克制（${metrics.fourCharIdiomPer1k.toFixed(1)} 次/千字）；用具体鲜活的白描替代套路化四字成语。`,
    );
  }

  if (z.mattr >= 1.2) {
    rules.push(
      `【高词汇丰富度（MATTR=${metrics.mattr.toFixed(3)}）】注意同义词与意象词汇的多样变化，避免在相邻意群中反复堆砌相同的形容词与动词。`,
    );
  } else if (z.mattr <= -1.2) {
    rules.push(
      `【朴素复沓用词（MATTR=${metrics.mattr.toFixed(3)}）】保持质朴克制的日常词库，无需刻意堆砌生僻华丽辞藻。`,
    );
  }

  if (z.dashPer1k >= 1.2) {
    rules.push(
      `【破折号张力（Z=+${z.dashPer1k.toFixed(2)}）】目标破折号达 ${metrics.punctuationPer1k.dash.toFixed(1)} 次/千字；可在插叙补充、语意急转或骤然停顿处恰当使用“——”。`,
    );
  }

  if (z.ellipsisPer1k >= 1.2) {
    rules.push(
      `【省略号留白（Z=+${z.ellipsisPer1k.toFixed(2)}）】目标省略号达 ${metrics.punctuationPer1k.ellipsis.toFixed(1)} 次/千字；在欲言又止、迟疑或思绪延宕处善用“……”。`,
    );
  }

  if (z.exclamationPer1k >= 1.2) {
    rules.push(
      `【外放感叹语气（Z=+${z.exclamationPer1k.toFixed(2)}）】对话与情绪高潮处可使用“！”释放鲜活张力。`,
    );
  } else if (z.exclamationPer1k <= -1.2) {
    rules.push(
      `【极度克制感叹号（Z=${z.exclamationPer1k.toFixed(2)}）】严控“！”的使用，以冷静克制的陈述句传达内在情绪力量。`,
    );
  }

  if (z.questionPer1k >= 1.2) {
    rules.push(
      `【反问与设问频次高（Z=+${z.questionPer1k.toFixed(2)}）】可在对话交锋或内心思辨处恰当引入设问或反问句式。`,
    );
  }

  if (z.dialogueRatio >= 1.2) {
    rules.push(
      `【强对话驱动（占比 ${(metrics.dialogueRatio * 100).toFixed(1)}%）】对白鲜活流畅，尽量通过人物话语与神态交互推进场景，避免大段枯燥旁白总结。`,
    );
  } else if (z.dialogueRatio <= -1.2) {
    rules.push(
      `【精炼对话与叙述主导（占比 ${(metrics.dialogueRatio * 100).toFixed(1)}%）】对白务必言简意赅、惜字如金，以叙述与氛围烘托承担主要篇幅。`,
    );
  }

  // Fallback balanced directive if no metric exceeded ±1.2
  if (rules.length === 0) {
    rules.push(
      `【均衡现代文学节奏】整体指标接近现代汉语均值（整句约 ${metrics.sentenceLenMean.toFixed(1)} 字、分句约 ${metrics.clauseLenMean.toFixed(1)} 字），重点通过下方质性法则与原文范例还原细微语感。`,
    );
  }

  return rules;
}

export interface CompilePromptParams {
  profile: StyleProfile;
  sourceText: string;
  intensity: StyleIntensity;
  selectedExemplars: SceneExemplar[];
  previousContext?: string;
}

export interface CompiledStylePrompt {
  systemInstruction: string;
  userPrompt: string;
  translatedRules: string[];
}

export function compileStylePrompt(params: CompilePromptParams): CompiledStylePrompt {
  const { profile, sourceText, intensity, selectedExemplars, previousContext } = params;
  const translatedRules = translateZScoresToRules(profile.quantitative);
  const intensitySpec = INTENSITY_DIRECTIVES[intensity];

  const topFunctionWords = Object.entries(profile.quantitative.functionWordFreq)
    .filter(([, freq]) => freq > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w, f]) => `“${w}”(${f.toFixed(1)}/千字)`)
    .join('、');

  const formatList = (items: string[]) =>
    items.length > 0 ? items.map((item, i) => `${i + 1}. ${item}`).join('\n') : '（无额外条目）';

  const exemplarsBlock =
    selectedExemplars.length > 0
      ? selectedExemplars
          .map(
            (ex, idx) =>
              `### 范例 ${idx + 1}（场景：${SCENE_NAME_ZH[ex.sceneType]}｜关键词：${ex.keywords.join('、') || '综合'}）\n「${ex.text}」\n- 笔法要点：${ex.whyRepresentative}`,
          )
          .join('\n\n')
      : '（当前资产暂无分场景范例，请严格遵循上述定量与质性法则。）';

  const systemInstruction = `你是一位精通中文计算文体学与现当代文学修辞的资深文学编辑，擅长将平实文本精准迁移为指定作家的文风。

## 一、目标文风身份与总纲
- 目标文风资产：${profile.name}${profile.authorHint ? `（${profile.authorHint}）` : ''}
- 核心文风总纲：${profile.qualitative.styleSummary || '保持目标作家的整体审美气质与语言质感。'}
- 叙事声音与视角：${profile.qualitative.narrativeVoice || '与目标语料保持一致的叙述距离与口吻。'}
- 目标特征高频虚词参考：${topFunctionWords || '以目标自然虚词分布为准'}

## 二、改写颗粒度与强度指令：${intensitySpec.label}
${formatList(intensitySpec.rules)}

## 三、定量文体硬约束（由 14 维 Z-score 自动转译）
${formatList(translatedRules)}

## 四、质性写作法则
### 1. 句法与节奏
${formatList(profile.qualitative.rhythmAndSyntax)}

### 2. 意象与感官描写
${formatList(profile.qualitative.imageryAndSensory)}

### 3. 用词与修辞特征
${formatList(profile.qualitative.lexiconStyle)}

### 4. 对话与人物口吻
${formatList(profile.qualitative.dialogueStyle)}

## 五、写作禁忌清单（严禁触犯）
${formatList(profile.qualitative.antiPatterns)}

## 六、动态检索命中的目标原文范例（仅供体悟语感与节奏，禁止抄袭范例情节）
${exemplarsBlock}

## 七、输出规范
- 仅输出改写后的纯中文文学正文，保持清晰自然段落。
- 严禁输出任何标题、解释说明、分析评语、引号包裹或 Markdown 代码块标记。`;

  const userParts: string[] = [];
  if (previousContext && previousContext.trim()) {
    userParts.push(
      `【上一段已仿写完成的末尾文气参考（约 180 字）——请自然承接其语气、节奏与人称，严禁重复复述以下任何内容】：\n「${previousContext.trim()}」`,
    );
  }
  userParts.push(
    `【待仿写源文本】（请以意群为颗粒度进行「${intensitySpec.label}」，忠实保留全部事件与逻辑因果）：\n\n${sourceText.trim()}`,
  );

  return {
    systemInstruction,
    userPrompt: userParts.join('\n\n'),
    translatedRules,
  };
}
