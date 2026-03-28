/**
 * EmbeddingService - 本地向量嵌入服务
 * 使用 Transformers.js 在浏览器端运行，无需服务器
 */

// 向量维度（all-MiniLM-L6-v2 输出 384 维）
const EMBEDDING_DIM = 384;

// 简单的哈希函数，用于降级方案
function simpleHash(str: string): number[] {
  const vector = new Array(EMBEDDING_DIM).fill(0);
  for (let i = 0; i < str.length; i++) {
    const charCode = str.charCodeAt(i);
    const idx = i % EMBEDDING_DIM;
    vector[idx] = (vector[idx] + charCode * (i + 1)) % 1000 / 1000;
  }
  // 归一化
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  return vector.map(v => v / (norm || 1));
}

// 计算余弦相似度
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB) || 1);
}

export class EmbeddingService {
  private pipeline: any = null;
  private isLoading = false;
  private loadPromise: Promise<void> | null = null;
  private cache: Map<string, number[]> = new Map();
  private useLocalModel = true; // 是否使用本地模型

  constructor() {
    // 尝试加载本地模型
    this.initModel();
  }

  /**
   * 初始化模型（异步加载）
   */
  private async initModel(): Promise<void> {
    if (this.pipeline || this.isLoading) return;
    
    this.isLoading = true;
    this.loadPromise = this.loadModel();
    
    try {
      await this.loadPromise;
    } catch (e) {
      console.warn('本地 Embedding 模型加载失败，将使用哈希降级方案:', e);
      this.useLocalModel = false;
    } finally {
      this.isLoading = false;
    }
  }

  private async loadModel(): Promise<void> {
    try {
      // 动态导入 Transformers.js
      const { pipeline } = await import('@xenova/transformers');
      
      console.log('正在加载本地 Embedding 模型...');
      
      // 使用多语言小模型，支持中文
      this.pipeline = await pipeline(
        'feature-extraction',
        'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
        { 
          progress_callback: (progress: any) => {
            if (progress.status === 'progress') {
              console.log(`模型加载进度: ${Math.round(progress.progress)}%`);
            }
          }
        }
      );
      
      console.log('✅ 本地 Embedding 模型加载完成');
      this.useLocalModel = true;
    } catch (e) {
      throw e;
    }
  }

  /**
   * 等待模型加载完成
   */
  async waitForReady(): Promise<boolean> {
    if (this.pipeline) return true;
    if (this.loadPromise) {
      try {
        await this.loadPromise;
        return !!this.pipeline;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * 生成文本的向量嵌入
   */
  async embed(text: string): Promise<number[]> {
    // 检查缓存
    const cacheKey = text.slice(0, 200); // 用前200字符作为缓存键
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    let embedding: number[];

    if (this.useLocalModel && this.pipeline) {
      try {
        // 使用本地模型
        const output = await this.pipeline(text, {
          pooling: 'mean',
          normalize: true
        });
        embedding = Array.from(output.data as Float32Array);
      } catch (e) {
        console.warn('本地模型推理失败，使用哈希降级:', e);
        embedding = simpleHash(text);
      }
    } else {
      // 降级方案：使用哈希
      embedding = simpleHash(text);
    }

    // 缓存结果
    this.cache.set(cacheKey, embedding);
    
    // 限制缓存大小
    if (this.cache.size > 1000) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }

    return embedding;
  }

  /**
   * 批量生成向量嵌入
   */
  async embedBatch(texts: string[]): Promise<number[][]> {
    return Promise.all(texts.map(t => this.embed(t)));
  }

  /**
   * 搜索最相似的文本
   */
  async searchSimilar(
    query: string,
    candidates: Array<{ text: string; embedding?: number[]; [key: string]: any }>,
    topK: number = 5,
    minSimilarity: number = 0.3
  ): Promise<Array<{ item: any; similarity: number }>> {
    const queryEmbedding = await this.embed(query);
    
    const results: Array<{ item: any; similarity: number }> = [];
    
    for (const candidate of candidates) {
      // 如果候选项没有预计算的嵌入，则计算
      const candidateEmbedding = candidate.embedding || await this.embed(candidate.text || candidate.summary || '');
      
      const similarity = cosineSimilarity(queryEmbedding, candidateEmbedding);
      
      if (similarity >= minSimilarity) {
        results.push({ item: candidate, similarity });
      }
    }
    
    // 按相似度排序
    results.sort((a, b) => b.similarity - a.similarity);
    
    return results.slice(0, topK);
  }

  /**
   * 检查模型是否可用
   */
  isAvailable(): boolean {
    return this.useLocalModel && !!this.pipeline;
  }

  /**
   * 获取状态信息
   */
  getStatus(): { available: boolean; loading: boolean; cacheSize: number } {
    return {
      available: this.isAvailable(),
      loading: this.isLoading,
      cacheSize: this.cache.size
    };
  }

  /**
   * 清除缓存
   */
  clearCache(): void {
    this.cache.clear();
  }
}

// 单例导出
export const embeddingService = new EmbeddingService();
