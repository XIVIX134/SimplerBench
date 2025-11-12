import type { VercelRequest, VercelResponse } from '@vercel/node';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const model = String(req.query.model || '');
  const run = String(req.query.run || '');
  const question = String(req.query.question || '');
  
  if (!model || !run || !question) {
    return res.status(400).json({ error: 'model, run, question required' });
  }
  
  try {
    const filePath = join(process.cwd(), 'responses', model, run, `q-${question}.json`);
    const data = await readFile(filePath, 'utf8');
    res.setHeader('Content-Type', 'application/json');
    res.status(200).send(data);
  } catch (error: any) {
    res.status(404).json({ 
      error: 'response not found', 
      details: error?.message 
    });
  }
}

