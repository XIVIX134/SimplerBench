import type { VercelRequest, VercelResponse } from '@vercel/node';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const model = String(req.query.model || '');
  const question = Number(req.query.question || 0);
  const per = Math.max(1, Math.min(5, Number(req.query.per || 2)));
  
  if (!model || !question) {
    return res.status(400).json({ error: 'model and question required' });
  }
  
  const dir = join(process.cwd(), 'responses', model);
  
  try {
    const runDirs = await readdir(dir, { withFileTypes: true });
    const buckets: Record<string, any[]> = {};
    
    for (const rd of runDirs) {
      if (!rd.isDirectory()) continue;
      
      const qPath = join(dir, rd.name, `q-${question}.json`);
      
      try {
        const raw = await readFile(qPath, 'utf8');
        const j = JSON.parse(raw);
        const key = (j?.predicted_choice ?? 'null') as string;
        const excerpt = String(j?.model_answer_raw ?? '').slice(0, 500);
        
        const row = {
          run: rd.name,
          is_correct: !!j?.is_correct,
          correct_answer: j?.correct_answer ?? null,
          predicted_choice: j?.predicted_choice ?? null,
          latency_ms: j?.latency_ms ?? null,
          excerpt,
        };
        
        if (!buckets[key]) buckets[key] = [];
        if (buckets[key].length < per) buckets[key].push(row);
      } catch {
        // Skip files that can't be read or parsed
      }
    }
    
    res.status(200).json({ 
      question_id: question, 
      examples: buckets 
    });
  } catch (error: any) {
    res.status(404).json({ 
      error: 'examples not available', 
      details: error?.message 
    });
  }
}

