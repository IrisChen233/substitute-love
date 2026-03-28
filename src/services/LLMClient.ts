/**
 * LLMClient - 统一的 LLM 调用接口
 * 支持运行时配置 + 多提供商 + 无API Key时自动降级
 */

import { isEnglish, t } from '../i18n/i18n';

export interface LLMConfig {
  provider: string;
  apiKey: string;
  model: string;
}

export interface DialoguePrompt {
  npcName: string;
  npcPersonality: string;
  npcSpeechPatterns: Record<string, string[]>;
  currentEmotion: { valence: number; arousal: number };
  affinity: number;
  event: string;
  playerInput?: string;
  recentHistory?: string[];
  scene?: string;
  gameContext?: string;
}

export interface DialogueResponse {
  dialogue: string;
  expression: string;
  innerThoughts: string;
  emotionChange: { valence: number; arousal: number };
  affinityChange: number;
}

export interface AISuggestion {
  type: 'friendly' | 'romantic' | 'playful' | 'investigative';
  text: string;
}

const STORAGE_KEY = 'substitute_love_llm_config';

export class LLMClient {
  private config: LLMConfig;

  constructor() {
    this.config = this.loadConfig() || this.detectConfig();
  }

  private detectConfig(): LLMConfig {
    let provider = 'none';
    let apiKey = '';
    const model = (import.meta as any).env?.VITE_LLM_MODEL || '';

    const env = (import.meta as any).env || {};
    if (env.VITE_GEMINI_API_KEY) { provider = 'gemini'; apiKey = env.VITE_GEMINI_API_KEY; }
    else if (env.VITE_ZHIPU_API_KEY) { provider = 'zhipu'; apiKey = env.VITE_ZHIPU_API_KEY; }
    else if (env.VITE_DEEPSEEK_API_KEY) { provider = 'deepseek'; apiKey = env.VITE_DEEPSEEK_API_KEY; }
    else if (env.VITE_OPENAI_API_KEY) { provider = 'openai'; apiKey = env.VITE_OPENAI_API_KEY; }

    return { provider, apiKey, model };
  }

  isAvailable(): boolean { return this.config.provider !== 'none' && !!this.config.apiKey; }

  saveConfig(config: Partial<LLMConfig>): void {
    this.config = { ...this.config, ...config };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
  }

  loadConfig(): LLMConfig | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  }

  getConfig(): LLMConfig { return { ...this.config }; }

  /**
   * ★ 测试 LLM 连接：发送一个简单的请求验证 API Key 和模型是否可用
   */
  async testConnection(): Promise<{ success: boolean; message: string }> {
    if (!this.isAvailable()) {
      return { success: false, message: isEnglish() ? 'Please select an AI provider and enter your API Key' : '请先选择 AI 提供商并输入 API Key' };
    }
    try {
      const testPrompt = isEnglish() ? 'Please reply with one sentence: Hello' : '请用一句话回复：你好';
      const response = await this.callLLM(testPrompt);
      if (response && response.trim().length > 0) {
        const prefix = isEnglish() ? 'Connected! Reply' : '连接成功！回复';
        return { success: true, message: `${prefix}: "${response.trim().slice(0, 50)}"` };
      }
      return { success: false, message: isEnglish() ? 'Connected but received no valid response' : '连接成功但未收到有效回复' };
    } catch (e: any) {
      const prefix = isEnglish() ? 'Connection failed' : '连接失败';
      const unknownErr = isEnglish() ? 'Unknown error' : '未知错误';
      return { success: false, message: `${prefix}: ${e.message || unknownErr}` };
    }
  }

  async generateDialogue(prompt: DialoguePrompt): Promise<DialogueResponse> {
    if (!this.isAvailable()) return this.fallbackDialogue(prompt);
    try {
      const systemPrompt = this.buildPrompt(prompt);
      const response = await this.callLLM(systemPrompt);
      return this.parseResponse(response);
    } catch (e) {
      console.error('LLM call failed:', e);
      return this.fallbackDialogue(prompt);
    }
  }

  private buildPrompt(p: DialoguePrompt): string {
    if (isEnglish()) {
      let emotionDesc = 'calm';
      if (p.currentEmotion.valence > 0.3) emotionDesc = 'happy';
      if (p.currentEmotion.valence < -0.3) emotionDesc = 'unhappy';
      let relDesc = 'stranger';
      if (p.affinity >= 80) relDesc = 'intimate';
      else if (p.affinity >= 60) relDesc = 'friend';
      else if (p.affinity >= 40) relDesc = 'acquaintance';
      else if (p.affinity >= 20) relDesc = 'familiar';

      return `# Role-play: ${p.npcName}
You are ${p.npcName}, personality traits: ${p.npcPersonality}.
## Speech style
${Object.entries(p.npcSpeechPatterns).map(([k, v]) => `- ${k}: ${(v as string[]).slice(0, 2).join(', ')}`).join('\n')}
## Current state
- Emotion: ${emotionDesc}
- Relationship: ${relDesc} (affinity ${p.affinity}/100)
${p.scene ? `- Scene: ${p.scene}` : ''}
${p.gameContext || ''}
## Event: ${p.event}
${p.playerInput ? `Player says: "${p.playerInput}"` : ''}
${p.recentHistory?.length ? `## Recent dialogue\n${p.recentHistory.slice(-3).join('\n')}` : ''}

You MUST respond in English. Output strict JSON (note: expression must come before dialogue):
{"expression":"neutral/happy/angry/sad/surprised/shy/thinking/smirk","dialogue":"dialogue content in English","innerThoughts":"inner thoughts in English","emotionChange":{"valence":0,"arousal":0},"affinityChange":0}`;
    } else {
      let emotionDesc = '平静';
      if (p.currentEmotion.valence > 0.3) emotionDesc = '开心';
      if (p.currentEmotion.valence < -0.3) emotionDesc = '不高兴';
      let relDesc = '陌生人';
      if (p.affinity >= 80) relDesc = '亲密';
      else if (p.affinity >= 60) relDesc = '朋友';
      else if (p.affinity >= 40) relDesc = '熟人';
      else if (p.affinity >= 20) relDesc = '认识';

      return `# 角色扮演：${p.npcName}
你是${p.npcName}，性格特点：${p.npcPersonality}。
## 说话风格
${Object.entries(p.npcSpeechPatterns).map(([k, v]) => `- ${k}: ${(v as string[]).slice(0, 2).join('、')}`).join('\n')}
## 当前状态
- 情绪：${emotionDesc}
- 关系：${relDesc}（好感度 ${p.affinity}/100）
${p.scene ? `- 场景：${p.scene}` : ''}
${p.gameContext || ''}
## 事件：${p.event}
${p.playerInput ? `玩家说："${p.playerInput}"` : ''}
${p.recentHistory?.length ? `## 最近对话\n${p.recentHistory.slice(-3).join('\n')}` : ''}

请用中文回复。严格输出JSON（注意：expression必须在dialogue前面）：
{"expression":"neutral/happy/angry/sad/surprised/shy/thinking/smirk","dialogue":"对话内容","innerThoughts":"内心想法","emotionChange":{"valence":0,"arousal":0},"affinityChange":0}`;
    }
  }

  private async callLLM(prompt: string): Promise<string> {
    const { provider, apiKey, model } = this.config;
    let url = '', headers: Record<string, string> = { 'Content-Type': 'application/json' }, body: object = {};

    switch (provider) {
      case 'gemini':
        url = `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-2.0-flash'}:generateContent?key=${apiKey}`;
        body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.8, maxOutputTokens: 1024 } };
        break;
      case 'zhipu':
        url = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = { model: model || 'glm-4-flash', messages: [{ role: 'user', content: prompt }], temperature: 0.8 };
        break;
      case 'deepseek':
        url = 'https://api.deepseek.com/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = { model: model || 'deepseek-chat', messages: [{ role: 'user', content: prompt }], temperature: 0.8 };
        break;
      case 'openai':
        url = 'https://api.openai.com/v1/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = { model: model || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.8 };
        break;
      default:
        throw new Error(isEnglish() ? `Unsupported provider: ${provider}` : `不支持的提供商: ${provider}`);
    }

    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!resp.ok) {
      const errorText = await resp.text().catch(() => '');
      throw new Error(isEnglish() ? `API request failed (${resp.status}): ${errorText.slice(0, 200)}` : `API 请求失败 (${resp.status}): ${errorText.slice(0, 200)}`);
    }
    const data = await resp.json();

    if (provider === 'gemini') return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return data.choices?.[0]?.message?.content || '';
  }

  /**
   * ★ 流式调用 LLM（用于实时显示对话）
   * @param prompt 提示词
   * @param onChunk 每次收到新内容时的回调
   * @returns 完整响应
   */
  async callLLMStream(prompt: string, onChunk: (chunk: string, fullText: string) => void): Promise<string> {
    const { provider, apiKey, model } = this.config;
    
    // Gemini 暂不支持流式，直接返回完整响应
    if (provider === 'gemini') {
      const result = await this.callLLM(prompt);
      onChunk(result, result);
      return result;
    }

    let url = '', headers: Record<string, string> = { 'Content-Type': 'application/json' }, body: object = {};

    switch (provider) {
      case 'zhipu':
        url = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = { model: model || 'glm-4-flash', messages: [{ role: 'user', content: prompt }], temperature: 0.8, stream: true };
        break;
      case 'deepseek':
        url = 'https://api.deepseek.com/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = { model: model || 'deepseek-chat', messages: [{ role: 'user', content: prompt }], temperature: 0.8, stream: true };
        break;
      case 'openai':
        url = 'https://api.openai.com/v1/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = { model: model || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.8, stream: true };
        break;
      default:
        // 不支持流式的提供商，回退到普通调用
        const result = await this.callLLM(prompt);
        onChunk(result, result);
        return result;
    }

    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    
    if (!resp.body) {
      const result = await this.callLLM(prompt);
      onChunk(result, result);
      return result;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      const lines = chunk.split('\n').filter(line => line.trim().startsWith('data:'));

      for (const line of lines) {
        const data = line.replace('data:', '').trim();
        if (data === '[DONE]') continue;

        try {
          const json = JSON.parse(data);
          const content = json.choices?.[0]?.delta?.content || '';
          if (content) {
            fullText += content;
            onChunk(content, fullText);
          }
        } catch (e) {
          // 忽略解析错误
        }
      }
    }

    return fullText;
  }

  /**
   * ★ 流式生成对话（用于自由对话）
   * onDialogueChunk 回调现在包含第三个参数 expression，
   * 在流式输出中实时检测到表情时传出
   */
  async generateDialogueStream(
    prompt: DialoguePrompt,
    onDialogueChunk: (chunk: string, fullDialogue: string, expression?: string) => void
  ): Promise<DialogueResponse> {
    if (!this.isAvailable()) return this.fallbackDialogue(prompt);

    try {
      const systemPrompt = this.buildPrompt(prompt);
      let fullResponse = '';
      let currentDialogue = '';
      let inDialogue = false;
      let dialogueStarted = false;
      let detectedExpression: string | undefined = undefined;

      await this.callLLMStream(systemPrompt, (chunk, fullText) => {
        fullResponse = fullText;
        
        // ★ 实时提取 expression 字段（一旦出现在流中就捕获）
        const exprMatch = fullText.match(/"expression"\s*:\s*"(\w+)"/);
        if (exprMatch && exprMatch[1] !== detectedExpression) {
          detectedExpression = exprMatch[1];
        }

        // 尝试实时提取 dialogue 字段
        if (!dialogueStarted) {
          const dialogueMatch = fullText.match(/"dialogue"\s*:\s*"/);
          if (dialogueMatch) {
            dialogueStarted = true;
            inDialogue = true;
            const startIdx = fullText.indexOf(dialogueMatch[0]) + dialogueMatch[0].length;
            const afterDialogue = fullText.substring(startIdx);
            let endIdx = -1;
            let escaped = false;
            for (let i = 0; i < afterDialogue.length; i++) {
              if (escaped) { escaped = false; continue; }
              if (afterDialogue[i] === '\\') { escaped = true; continue; }
              if (afterDialogue[i] === '"') { endIdx = i; break; }
            }
            if (endIdx > 0) {
              currentDialogue = afterDialogue.substring(0, endIdx);
              inDialogue = false;
            } else {
              currentDialogue = afterDialogue;
            }
            onDialogueChunk(currentDialogue, currentDialogue, detectedExpression);
          }
        } else if (inDialogue) {
          const dialogueMatch = fullText.match(/"dialogue"\s*:\s*"/);
          if (dialogueMatch) {
            const startIdx = fullText.indexOf(dialogueMatch[0]) + dialogueMatch[0].length;
            const afterDialogue = fullText.substring(startIdx);
            let endIdx = -1;
            let escaped = false;
            for (let i = 0; i < afterDialogue.length; i++) {
              if (escaped) { escaped = false; continue; }
              if (afterDialogue[i] === '\\') { escaped = true; continue; }
              if (afterDialogue[i] === '"') { endIdx = i; break; }
            }
            if (endIdx > 0) {
              const newDialogue = afterDialogue.substring(0, endIdx);
              if (newDialogue.length > currentDialogue.length) {
                const newChunk = newDialogue.substring(currentDialogue.length);
                currentDialogue = newDialogue;
                onDialogueChunk(newChunk, currentDialogue, detectedExpression);
              }
              inDialogue = false;
            } else {
              const newDialogue = afterDialogue;
              if (newDialogue.length > currentDialogue.length) {
                const newChunk = newDialogue.substring(currentDialogue.length);
                currentDialogue = newDialogue;
                onDialogueChunk(newChunk, currentDialogue, detectedExpression);
              }
            }
          }
        }
      });

      return this.parseResponse(fullResponse);
    } catch (e) {
      console.error('LLM stream call failed:', e);
      return this.fallbackDialogue(prompt);
    }
  }

  /**
   * 直接调用 LLM（公开方法，用于简单的文本生成）
   */
  async callLLMDirect(prompt: string): Promise<string> {
    if (!this.isAvailable()) return '';
    try {
      return await this.callLLM(prompt);
    } catch (e) {
      console.error('LLM call failed:', e);
      return '';
    }
  }

  private parseResponse(text: string): DialogueResponse {
    try {
      // ★ 【修复】用非贪婪匹配 + 平衡括号提取 JSON
      const m = text.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/);
      if (m) {
        const p = JSON.parse(m[0]);
        return {
          dialogue: p.dialogue || '', 
          expression: p.expression || 'neutral',
          innerThoughts: p.innerThoughts || '', 
          // ★ 【修复】确保 emotionChange 有完整的 valence 和 arousal
          emotionChange: { 
            valence: p.emotionChange?.valence ?? 0, 
            arousal: p.emotionChange?.arousal ?? 0 
          },
          affinityChange: p.affinityChange || 0,
        };
      }
    } catch (e) {
      console.warn('LLM response parse failed:', e, 'raw text:', text.substring(0, 200));
    }
    // ★ fallback: 如果解析失败，把整个文本当作对话
    const cleanText = text.replace(/```json?|```/g, '').replace(/\{[\s\S]*\}/g, '').trim();
    return { dialogue: cleanText || text, expression: 'neutral', innerThoughts: '', emotionChange: { valence: 0, arousal: 0 }, affinityChange: 0 };
  }

  /**
   * 生成AI对话建议
   */
  async generateSuggestions(context: {
    npcName: string;
    npcPersonality: string;
    affinity: number;
    scene: string;
    recentHistory?: string[];
    gameDay: number;
    phase: string;
    timeSlot?: string;
    currentDialogue?: string;
    specialDayInfo?: string;
    freeDialogueContext?: {
      eventContext?: string;
      emotionalState?: string;
      topicsUnlocked?: string[];
      dangerTopics?: string[];
      specialPrompt?: string;
    };
    playerStats?: {
      academic: number;
      exposure: number;
      selfIdentity: number;
    };
  }): Promise<AISuggestion[]> {
    if (!this.isAvailable()) return this.fallbackSuggestions(context);

    let prompt: string;

    if (isEnglish()) {
      // English version
      const relLevel = context.affinity >= 60 ? 'close' : context.affinity >= 30 ? 'getting familiar' : 'not very close yet';
      const phaseHint = context.phase === '生存期' ? 'Academic pressure is high right now, conversations can revolve around studying and campus life' :
        context.phase === '破冰期' ? 'You can get to know each other more deeply, but be careful not to expose your identity' :
        context.phase === '深入期' ? 'Feelings are deepening, you can express yourself more sincerely' :
        'It\'s time to make decisions, conversations can be more heartfelt';

      let storyContext = '';
      if (context.freeDialogueContext) {
        const fc = context.freeDialogueContext;
        if (fc.eventContext) storyContext += `\n- Current story: ${fc.eventContext}`;
        if (fc.emotionalState) storyContext += `\n- ${context.npcName}'s mood: ${fc.emotionalState}`;
        if (fc.topicsUnlocked?.length) storyContext += `\n- Available topics: ${fc.topicsUnlocked.join(', ')}`;
        if (fc.dangerTopics?.length) storyContext += `\n- ⚠️ Danger topics (increases exposure): ${fc.dangerTopics.join(', ')}`;
        if (fc.specialPrompt) storyContext += `\n- Special hint: ${fc.specialPrompt}`;
      }

      let statsInfo = '';
      if (context.playerStats) {
        const { academic, exposure, selfIdentity } = context.playerStats;
        if (exposure > 60) statsInfo += '\n- ⚠️ Exposure is very high, be careful with your words!';
        if (selfIdentity > 50) statsInfo += '\n- Self-identity is high, you can express yourself more authentically';
        if (academic < 40) statsInfo += '\n- Academic pressure is heavy, consider talking about studies';
      }

      prompt = `You are the AI assistant for the romance game "Substitute Lover", helping the player choose appropriate dialogue responses.

## Current scene
- Talking to: ${context.npcName} (${context.npcPersonality})
- Location: ${context.scene}
- Time: Day ${context.gameDay} ${context.timeSlot || ''} ${context.phase}${context.specialDayInfo ? '\n- ★ ' + context.specialDayInfo : ''}
- Relationship: ${relLevel} (affinity ${context.affinity}/100)
- ${phaseHint}${storyContext}${statsInfo}

## [MOST IMPORTANT] What ${context.npcName} just said
${context.currentDialogue || '(Conversation just started)'}
${context.recentHistory?.length ? `\n## Previous dialogue history\n${context.recentHistory.slice(-4).join('\n')}` : ''}

## Game background
The player (Zhou Chengyi) is impersonating his twin brother Zhou Chengyuan. When speaking, keep in mind:
- Cannot mention shared memories you don't know about (would expose your identity)
- Cannot act too unlike Zhou Chengyuan
- But can subtly show "changes" (let the character notice a different you)

## Requirements
[KEY] You must generate suggestions for the player (Zhou Chengyi) responding to what ${context.npcName} just said!
- Must be a direct response to what ${context.npcName} just said
- These are the player's lines, NOT ${context.npcName}'s lines
- Should be natural and fit the current dialogue context
- 1-2 sentences each
- All text must be in English

Output strict JSON array:
[
  {"type":"friendly","text":"a friendly response to the recent dialogue"},
  {"type":"romantic","text":"a flirty/caring response matching the relationship level"},
  {"type":"playful","text":"a lighthearted playful response"},
  {"type":"investigative","text":"a response that advances the relationship or learns about the other person"}
]
Output only JSON, nothing else.`;
    } else {
      // Chinese version (original)
      const relLevel = context.affinity >= 60 ? '亲近' : context.affinity >= 30 ? '逐渐熟悉' : '还不太熟';
      const phaseHint = context.phase === '生存期' ? '现在学业压力很大，对话可以围绕学习和校园生活' :
        context.phase === '破冰期' ? '可以更深入地了解对方，但要注意不暴露身份' :
        context.phase === '深入期' ? '感情在加深，可以更真诚地表达' :
        '到了做抉择的时候，对话可以更走心';

      let storyContext = '';
      if (context.freeDialogueContext) {
        const fc = context.freeDialogueContext;
        if (fc.eventContext) storyContext += `\n- 当前剧情：${fc.eventContext}`;
        if (fc.emotionalState) storyContext += `\n- ${context.npcName}的情绪：${fc.emotionalState}`;
        if (fc.topicsUnlocked?.length) storyContext += `\n- 可以聊的话题：${fc.topicsUnlocked.join('、')}`;
        if (fc.dangerTopics?.length) storyContext += `\n- ⚠️ 危险话题（会增加暴露）：${fc.dangerTopics.join('、')}`;
        if (fc.specialPrompt) storyContext += `\n- 特别提示：${fc.specialPrompt}`;
      }

      let statsInfo = '';
      if (context.playerStats) {
        const { academic, exposure, selfIdentity } = context.playerStats;
        if (exposure > 60) statsInfo += '\n- ⚠️ 暴露值很高，说话要小心！';
        if (selfIdentity > 50) statsInfo += '\n- 自我认同较高，可以更真实地表达';
        if (academic < 40) statsInfo += '\n- 学业压力大，可以聊学习相关话题';
      }

      prompt = `你是恋爱游戏《替身恋人》的AI助手，帮助玩家选择合适的对话回应。

## 当前场景
- 对话对象：${context.npcName}（${context.npcPersonality}）
- 地点：${context.scene}
- 时间：第${context.gameDay}天 ${context.timeSlot || ''} ${context.phase}${context.specialDayInfo ? '\n- ★ ' + context.specialDayInfo : ''}
- 关系：${relLevel}（好感度${context.affinity}/100）
- ${phaseHint}${storyContext}${statsInfo}

## 【最重要】刚才${context.npcName}说的话
${context.currentDialogue || '（刚开始对话）'}
${context.recentHistory?.length ? `\n## 之前的对话历史\n${context.recentHistory.slice(-4).join('\n')}` : ''}

## 游戏背景
玩家（周承逸）在冒充双胞胎哥哥周承远。说话时要注意：
- 不能提到不知道的共同回忆（会暴露身份）
- 不能表现得太不像周承远
- 但也可以适当展现"变化"（让角色注意到不同的你）

## 要求
【关键】你要生成的是玩家（周承逸）回应${context.npcName}刚才说的话的建议！
- 必须是对${context.npcName}刚才说的话的直接回应
- 不是${context.npcName}说的话，是玩家要说的话
- 要自然、贴合当前对话情境
- 每条1-2句话

严格输出JSON数组：
[
  {"type":"friendly","text":"针对刚才对话的友好回应"},
  {"type":"romantic","text":"符合关系程度的暧昧/关心回应"},
  {"type":"playful","text":"轻松俏皮的回应"},
  {"type":"investigative","text":"推进关系或了解对方的对话"}
]
只输出JSON，不要其他内容。`;
    }

    try {
      const response = await this.callLLM(prompt);
      const match = response.match(/\[[\s\S]*\]/);
      if (match) {
        return JSON.parse(match[0]) as AISuggestion[];
      }
    } catch (e) {
      console.error('Failed to generate suggestions:', e);
    }
    return this.fallbackSuggestions(context);
  }

  private fallbackSuggestions(context: { npcName: string; npcPersonality: string; affinity: number }): AISuggestion[] {
    if (isEnglish()) {
      const templates: Record<string, AISuggestion[]> = {
        tsundere: [
          { type: 'friendly', text: 'How did you find today\'s class?' },
          { type: 'romantic', text: 'You\'re here alone... want to hang out for a bit?' },
          { type: 'playful', text: 'Don\'t be so serious all the time, give me a smile?' },
          { type: 'investigative', text: 'You always come here. Do you like this place?' },
        ],
        kuudere: [
          { type: 'friendly', text: 'Did anything nice happen today?' },
          { type: 'romantic', text: 'Being with you... feels really reassuring.' },
          { type: 'playful', text: 'Your lunch box is really delicious!' },
          { type: 'investigative', text: 'About the past... how much do you remember?' },
        ],
        haraguro: [
          { type: 'friendly', text: 'Your recent article was really insightful.' },
          { type: 'romantic', text: 'You know, you look really focused when you take photos.' },
          { type: 'playful', text: 'No interrogation today? I almost miss it.' },
          { type: 'investigative', text: 'Why are you so obsessed with the truth?' },
        ],
      };
      return templates[context.npcPersonality] || templates.tsundere;
    } else {
      const templates: Record<string, AISuggestion[]> = {
        tsundere: [
          { type: 'friendly', text: '今天的课你觉得怎么样？' },
          { type: 'romantic', text: '你一个人在这里...要不要一起待会儿？' },
          { type: 'playful', text: '别老是绷着脸嘛，笑一个？' },
          { type: 'investigative', text: '你每次都来这里，是喜欢这个地方吗？' },
        ],
        kuudere: [
          { type: 'friendly', text: '今天有什么开心的事吗？' },
          { type: 'romantic', text: '能跟你在一起...感觉很安心。' },
          { type: 'playful', text: '你做的便当真的很好吃！' },
          { type: 'investigative', text: '以前的事...你还记得多少？' },
        ],
        haraguro: [
          { type: 'friendly', text: '你最近写的报道很有深度。' },
          { type: 'romantic', text: '你知道吗，你拍照的样子很认真。' },
          { type: 'playful', text: '今天不审问我了？感觉少了点什么。' },
          { type: 'investigative', text: '你为什么这么执着于真相？' },
        ],
      };
      return templates[context.npcPersonality] || templates.tsundere;
    }
  }

  private fallbackDialogue(p: DialoguePrompt): DialogueResponse {
    if (isEnglish()) {
      const templates: Record<string, Record<string, { dialogue: string; expression: string }>> = {
        tsundere: {
          greeting: { dialogue: 'Oh, it\'s you again. What do you want?', expression: 'neutral' },
          chat: { dialogue: 'Hmph, you think I\'m free? ...Well, since you\'re here, go ahead.', expression: 'tsun' },
          gift: { dialogue: 'Th-this is for me? I-I\'m not happy about it or anything!', expression: 'shy' },
        },
        kuudere: {
          greeting: { dialogue: 'Chengyuan... you\'re here.', expression: 'slight_smile' },
          chat: { dialogue: 'Hmm... the old you didn\'t usually start conversations like this.', expression: 'thinking' },
          gift: { dialogue: 'Thank you... you remembered.', expression: 'happy' },
        },
        haraguro: {
          greeting: { dialogue: '...What a coincidence, running into you again, Zhou Chengyuan.', expression: 'fake_smile' },
          chat: { dialogue: 'Interesting. But I have a question for you...', expression: 'thinking' },
          gift: { dialogue: 'Oh? What\'s the intention behind this?', expression: 'scheming' },
        },
      };
      const tpl = templates[p.npcPersonality] || templates.tsundere;
      const r = tpl[p.event] || tpl.chat || { dialogue: '...', expression: 'neutral' };
      return { ...r, innerThoughts: '...', emotionChange: { valence: 0.1, arousal: 0.05 }, affinityChange: 1 };
    } else {
      const templates: Record<string, Record<string, { dialogue: string; expression: string }>> = {
        tsundere: {
          greeting: { dialogue: '哦，又是你。有什么事吗？', expression: 'neutral' },
          chat: { dialogue: '哼，你以为我很闲吗？...不过既然你都来了，就说吧。', expression: 'tsun' },
          gift: { dialogue: '这...这是给我的？才、才不是很开心呢！', expression: 'shy' },
        },
        kuudere: {
          greeting: { dialogue: '承远...你来了。', expression: 'slight_smile' },
          chat: { dialogue: '嗯...以前的你，不太会主动找人聊天呢。', expression: 'thinking' },
          gift: { dialogue: '谢谢...你还记得。', expression: 'happy' },
        },
        haraguro: {
          greeting: { dialogue: '...真巧，又遇到你了，周承远同学。', expression: 'fake_smile' },
          chat: { dialogue: '有意思。不过我有个问题想问你...', expression: 'thinking' },
          gift: { dialogue: '嗯？这是什么意图呢？', expression: 'scheming' },
        },
      };
      const tpl = templates[p.npcPersonality] || templates.tsundere;
      const r = tpl[p.event] || tpl.chat || { dialogue: '...', expression: 'neutral' };
      return { ...r, innerThoughts: '...', emotionChange: { valence: 0.1, arousal: 0.05 }, affinityChange: 1 };
    }
  }
}
