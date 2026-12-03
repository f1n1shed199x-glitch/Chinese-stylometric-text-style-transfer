import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import { FAST_MODEL, PRO_MODEL } from './src/config/models.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('服务端未检测到 GEMINI_API_KEY，请在 Settings > Secrets 面板配置 API 密钥。');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const statusMatch = rawMessage.match(/\b(400|401|403|404|429|500|503)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 500;

  if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API 密钥无效或权限不足，请在 Settings > Secrets 面板检查配置。',
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        '当前模型配额已达上限（429）。可点击顶栏切换至「Flash Lite 极速模式（gemini-3.1-flash-lite）」，或在 Settings > Secrets 面板绑定计费 API 密钥以提升配额。',
    };
  }
  if (status === 404 || rawMessage.includes('NOT_FOUND')) {
    return {
      status: 404,
      message:
        '所选模型已下线或名称无效（404）。请在顶栏切换为「gemini-3.1-flash-lite」或「gemini-4-hydrogen」。',
    };
  }
  return { status: status >= 400 && status < 600 ? status : 500, message: rawMessage };
}

function parseModelJson<T>(rawText: string | undefined): T {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    throw new Error('模型返回内容为空，请重试或切换模型。');
  }
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const jsonPayload = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(jsonPayload) as T;
  } catch {
    throw new Error('模型返回格式未能解析为有效 JSON，请稍后重试。');
  }
}

const MAP_CHUNK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    sceneType: {
      type: Type.STRING,
      enum: ['narration', 'dialogue', 'scenery', 'psychology', 'action'],
      description: '该文本块最核心的文学场景类型（五选一）。',
    },
    rhythmNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2~4 条关于句长节奏、分句停顿、标点呼吸与语速推进的具体观察。',
    },
    imageryNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2~4 条关于意象选取、感官维度（视觉/听觉/触觉/嗅觉）与比喻修辞的观察。',
    },
    lexiconNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2~4 条关于用词雅俗、虚词偏好、文白比例、动词/形容词使用习惯的观察。',
    },
    excerpt: {
      type: Type.STRING,
      description:
        '必须严格一字不差地从输入原文中连续截取的 250~450 字代表性精华片段，严禁改写、删字、润色或拼接。',
    },
    whyRepresentative: {
      type: Type.STRING,
      description: '1~2 句话说明为何该片段最能代表此块语料的文风特征。',
    },
    keywords: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3~6 个提炼该片段场景与笔法核心特征的中文关键词。',
    },
  },
  required: [
    'sceneType',
    'rhythmNotes',
    'imageryNotes',
    'lexiconNotes',
    'excerpt',
    'whyRepresentative',
    'keywords',
  ],
};

const REDUCE_PROFILE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    styleSummary: {
      type: Type.STRING,
      description: '120~200 字的整体文风总纲，凝练概括作家的美学气质、叙事调性与核心辨识度。',
    },
    narrativeVoice: {
      type: Type.STRING,
      description: '叙事视角、叙述者距离感、情感克制/外放程度与评述介入习惯的清晰说明。',
    },
    rhythmAndSyntax: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '4~6 条具体可执行的句法与节奏规则（结合定量句长、分句、标点与意群推进规律）。',
    },
    imageryAndSensory: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '4~6 条意象系统、环境烘托与感官描写规则。',
    },
    lexiconStyle: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '4~6 条词汇雅俗、文白比例、虚词搭配与修辞倾向规则。',
    },
    dialogueStyle: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3~5 条人物对话节奏、口吻特征、对话引导语及潜台词处理规则。',
    },
    antiPatterns: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '4~6 条明确的写作禁忌清单（仿写时绝不可出现的违和词句、腔调或现代网文/翻译腔套话）。',
    },
  },
  required: [
    'styleSummary',
    'narrativeVoice',
    'rhythmAndSyntax',
    'imageryAndSensory',
    'lexiconStyle',
    'dialogueStyle',
    'antiPatterns',
  ],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Stage 2: Map phase - extract local stylistic notes & verbatim exemplar from one chunk
  app.post('/api/gemini/map-chunk', async (req: Request, res: Response) => {
    try {
      const { chunkText, chunkIndex, totalChunks, modelId } = req.body as {
        chunkText?: string;
        chunkIndex?: number;
        totalChunks?: number;
        modelId?: string;
      };

      if (!chunkText || typeof chunkText !== 'string' || !chunkText.trim()) {
        res.status(400).json({ error: '缺少有效的文本块内容。' });
        return;
      }

      const ai = createGeminiClient();
      const targetModel = typeof modelId === 'string' && modelId.trim() ? modelId.trim() : FAST_MODEL;

      const systemInstruction = `你是一位严谨的现代中文文学文体学研究员。请对给定的中文文学文本块进行微观文体特征提炼，并严格输出符合 Schema 的 JSON。
关键纪律：
1. 所有分析必须基于文本事实，指出具体可复现的语言规律，避免空泛夸赞（如“文笔优美”“生动形象”）。
2. excerpt 字段必须严格一字不差地从原文中连续截取 250~450 字最具代表性的完整段落或意群片段，绝对禁止改写、删改或重新组织文字。
3. sceneType 必须根据该块（尤其是截取片段）的主导功能从 narration（叙述）、dialogue（对话）、scenery（景物）、psychology（心理）、action（动作）中五选一。`;

      const userPrompt = `请分析以下第 ${(chunkIndex ?? 0) + 1}/${totalChunks ?? 1} 个语料抽样块，并提取文体观察与原文精华片段：\n\n"""\n${chunkText}\n"""`;

      const response = await ai.models.generateContent({
        model: targetModel,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: MAP_CHUNK_SCHEMA,
        },
      });

      const parsed = parseModelJson<Record<string, unknown>>(response.text);
      res.json({ data: parsed, modelUsed: targetModel });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Stage 2: Reduce phase - synthesize global QualitativeRules from Z-scores + Map notes
  app.post('/api/gemini/reduce-profile', async (req: Request, res: Response) => {
    try {
      const { profileName, authorHint, zScoreSummary, mapObservations, useProModel, modelId } =
        req.body as {
          profileName?: string;
          authorHint?: string;
          zScoreSummary?: string;
          mapObservations?: unknown[];
          useProModel?: boolean;
          modelId?: string;
        };

      if (!zScoreSummary || !Array.isArray(mapObservations) || mapObservations.length === 0) {
        res.status(400).json({ error: '缺少定量 Z-score 摘要或 Map 阶段局部观察结果。' });
        return;
      }

      const ai = createGeminiClient();
      const targetModel =
        typeof modelId === 'string' && modelId.trim()
          ? modelId.trim()
          : useProModel
            ? PRO_MODEL
            : FAST_MODEL;

      const systemInstruction = `你是一位资深中文文学编辑部主编兼计算文体学专家。你的任务是将“本地测算的定量文体指标（Z-score 偏离摘要）”与“多个文本块的微观 Map 观察”综合归纳为一份高度可执行、透明可控的《作家质性写作法则（QualitativeRules）》。
核心原则：
1. 规则必须服务于后续“以意群为颗粒度”的高质量文学仿写：每条规则都要明确写出“该做什么、怎么做到、避免什么”，杜绝空泛的文学评语。
2. 充分对齐定量数据：例如若句长显著偏短或分句紧凑，在 rhythmAndSyntax 中应给出清晰的意群切分与节奏建议；若“的”字或文言成分偏离显著，应在 lexiconStyle 中给出具体用词策略。
3. antiPatterns（写作禁忌清单）必须尖锐、具体，精准列出一旦出现就会破坏该作家文风的典型败笔（例如现代网络流行语、过度抒情排比、机械翻译腔等）。
4. 严格输出符合 JSON Schema 的中文内容。`;

      const promptParts = [
        `【目标文风资产名称】：${profileName || '未命名文风'}`,
        authorHint ? `【作者/出处备注】：${authorHint}` : '',
        `\n【一、本地定量文体学指纹与显著 Z-score 摘要】\n${zScoreSummary}`,
        `\n【二、Map 阶段各抽样块微观观察汇总（共 ${mapObservations.length} 块）】\n${JSON.stringify(
          mapObservations,
          null,
          2,
        )}`,
        `\n请基于以上定量证据与局部观察，合成全局一致的 QualitativeRules。`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: targetModel,
        contents: promptParts,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: REDUCE_PROFILE_SCHEMA,
        },
      });

      const parsed = parseModelJson<Record<string, unknown>>(response.text);
      res.json({ data: parsed, modelUsed: targetModel });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Stage 3: Controlled Style Transfer Generation
  app.post('/api/gemini/transfer', async (req: Request, res: Response) => {
    try {
      const { systemInstruction, userPrompt, useProModel, modelId } = req.body as {
        systemInstruction?: string;
        userPrompt?: string;
        useProModel?: boolean;
        modelId?: string;
      };

      if (!systemInstruction || !userPrompt) {
        res.status(400).json({ error: '缺少系统提示词或待仿写源文本。' });
        return;
      }

      const ai = createGeminiClient();
      const targetModel =
        typeof modelId === 'string' && modelId.trim()
          ? modelId.trim()
          : useProModel
            ? PRO_MODEL
            : FAST_MODEL;

      const response = await ai.models.generateContent({
        model: targetModel,
        contents: userPrompt,
        config: {
          systemInstruction,
        },
      });

      const outputText = (response.text ?? '').trim();
      if (!outputText) {
        res.status(502).json({ error: '模型返回为空，未能生成仿写正文。' });
        return;
      }

      res.json({ data: { outputText }, modelUsed: targetModel });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  const CRITIQUE_SCHEMA = {
    type: Type.OBJECT,
    properties: {
      semanticFidelityScore: {
        type: Type.NUMBER,
        description: '0~100 整数评分：衡量改写稿是否忠实保留源文本的全部事实、人物、动作与逻辑因果（不遗漏、不编造新情节）。',
      },
      fluencyScore: {
        type: Type.NUMBER,
        description: '0~100 整数评分：衡量中文表达的自然流畅度、文学质感及是否摆脱生硬翻译腔或机械拼凑感。',
      },
      violatedAntiPatterns: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '列出改写稿中实际触犯的写作禁忌项（若未触犯任何禁忌，必须返回空数组 []）。',
      },
      actionableFeedback: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2~4 条具体可执行的定向修改建议，指向具体意群、节奏或用词调整方向。',
      },
    },
    required: [
      'semanticFidelityScore',
      'fluencyScore',
      'violatedAntiPatterns',
      'actionableFeedback',
    ],
  };

  // Stage 3: Critic Semantic Fidelity & Anti-Pattern Evaluation
  app.post('/api/gemini/critique', async (req: Request, res: Response) => {
    try {
      const {
        profileName,
        styleSummary,
        antiPatterns,
        sourceText,
        generatedText,
        metricSummary,
        modelId,
      } = req.body as {
        profileName?: string;
        styleSummary?: string;
        antiPatterns?: string[];
        sourceText?: string;
        generatedText?: string;
        metricSummary?: string;
        modelId?: string;
      };

      if (!sourceText || !generatedText) {
        res.status(400).json({ error: '缺少源文本或改写文本，无法执行评审。' });
        return;
      }

      const ai = createGeminiClient();
      const targetModel =
        typeof modelId === 'string' && modelId.trim() ? modelId.trim() : FAST_MODEL;

      const systemInstruction = `你是一位严格客观的中文文学审校评审专家（Critic）。你的职责是对“受控仿写稿”进行原意保真度、中文流畅度与禁忌项核查，并严格输出符合 Schema 的 JSON。
评审标准：
1. 允许并鼓励以「意群」为单位自由拆合句子、调整语序和替换修辞——不要因为句数与原文不同而扣分！
2. 仅当遗漏重要事实、扭曲人物关系/逻辑因果或凭空编造新情节时，才扣减 semanticFidelityScore。
3. 核查改写稿是否真实触犯了提供的 antiPatterns 清单；若未触犯，violatedAntiPatterns 必须返回空数组 []，切勿吹毛求疵。
4. actionableFeedback 必须具体可执行，便于下一轮 Refiner 精准修订。`;

      const antiList =
        Array.isArray(antiPatterns) && antiPatterns.length > 0
          ? antiPatterns.map((a, i) => `${i + 1}. ${a}`).join('\n')
          : '（无特定禁忌项）';

      const userPrompt = `【目标文风】：${profileName || '未命名文风'}
【文风总纲】：${styleSummary || '无'}
【写作禁忌清单】：
${antiList}
${metricSummary ? `\n【本地文体指标对比参考】：\n${metricSummary}` : ''}

【源文本】：
"""
${sourceText}
"""

【待评审仿写稿】：
"""
${generatedText}
"""

请严格按照 JSON Schema 输出评分、触犯的禁忌项与具体精修建议。`;

      const response = await ai.models.generateContent({
        model: targetModel,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: CRITIQUE_SCHEMA,
        },
      });

      const parsed = parseModelJson<Record<string, unknown>>(response.text);
      res.json({ data: parsed, modelUsed: targetModel });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Stage 3: Targeted Refiner Pass
  app.post('/api/gemini/refine', async (req: Request, res: Response) => {
    try {
      const { systemInstruction, userPrompt, useProModel, modelId } = req.body as {
        systemInstruction?: string;
        userPrompt?: string;
        useProModel?: boolean;
        modelId?: string;
      };

      if (!systemInstruction || !userPrompt) {
        res.status(400).json({ error: '缺少精修指令或草稿正文。' });
        return;
      }

      const ai = createGeminiClient();
      const targetModel =
        typeof modelId === 'string' && modelId.trim()
          ? modelId.trim()
          : useProModel
            ? PRO_MODEL
            : FAST_MODEL;

      const response = await ai.models.generateContent({
        model: targetModel,
        contents: userPrompt,
        config: {
          systemInstruction,
        },
      });

      const outputText = (response.text ?? '').trim();
      if (!outputText) {
        res.status(502).json({ error: '模型返回为空，未能完成定向精修。' });
        return;
      }

      res.json({ data: { outputText }, modelUsed: targetModel });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Frontend serving: Vite dev middleware in development, static dist in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MoWen server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MoWen server:', err);
  process.exit(1);
});
