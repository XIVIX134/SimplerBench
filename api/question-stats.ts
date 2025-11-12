import type { VercelRequest, VercelResponse } from '@vercel/node';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const model = String(req.query.model || '');
  
  if (!model) {
    return res.status(400).json({ error: 'model required' });
  }
  
  try {
    const filePath = join(process.cwd(), 'results', model, 'question_stats.json');
    const data = await readFile(filePath, 'utf8');
    res.setHeader('Content-Type', 'application/json');
    res.status(200).send(data);
  } catch (error: any) {
    res.status(404).json({ 
      error: 'question stats not found', 
      details: error?.message 
    });
  }
}

