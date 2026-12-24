// 저장소 고르기. 기본은 내장 그래프DB이고, PI_NEO4J_URL이 있으면 Neo4j를 씁니다.
import path from 'node:path';

export async function openBackend(env, dataDir) {
  if (env.PI_NEO4J_URL) {
    const { neo4jBackend } = await import('./neo4j.js');
    return neo4jBackend({ url: env.PI_NEO4J_URL, user: env.PI_NEO4J_USER || 'neo4j', password: env.PI_NEO4J_PASSWORD || '', database: env.PI_NEO4J_DATABASE || undefined });
  }
  const { ladybugBackend } = await import('./ladybug.js');
  return ladybugBackend(path.join(dataDir, 'projects'));
}
