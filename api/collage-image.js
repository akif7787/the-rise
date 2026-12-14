'use strict';
const { member, rateLimit, body, httpError } = require('../lib/server');
const ROLES = ['Admin', 'Editor', 'Moderator'];
const ASPECTS = ['16:9', '1:1', '4:5', '9:16', '3:2'];
const STYLES = {
  newspaper: 'Editorial newspaper collage, torn paper, layered photography and restrained red accents.',
  vintage: 'Vintage editorial collage, monochrome portraits, aged paper, mustard accent strips, ink texture.',
  concept: 'Conceptual editorial illustration, photographic cutouts, layered landmarks and symbolic objects.',
  custom: 'Polished editorial composition following the supplied art direction.'
};
function imageInput(value) {
  if (!value || !['image/png', 'image/jpeg', 'image/webp'].includes(value.mimeType) || typeof value.data !== 'string' || value.data.length > 1000000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)) throw httpError(400, 'Use PNG, JPEG or WebP references, at most 750 KB each.');
  const b = Buffer.from(value.data, 'base64');
  const valid = value.mimeType === 'image/png' ? b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : value.mimeType === 'image/jpeg' ? b[0] === 255 && b[1] === 216 && b[2] === 255 : b.toString('ascii',0,4) === 'RIFF' && b.toString('ascii',8,12) === 'WEBP';
  if (!valid) throw httpError(400, 'A reference image is invalid. Please upload it again.');
  return { type: 'image', mime_type: value.mimeType, data: value.data };
}
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ok:false,error:'Method not allowed.'}); }
  try {
    if (!/^Bearer\s+\S+$/i.test(req.headers.authorization || '')) throw httpError(401, 'Sign in to the Newsroom to use AI.');
    const user = await member(req);
    if (!ROLES.includes(user.role)) throw httpError(403, 'Your Newsroom role cannot generate images.');
    const key = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_IMAGE_MODEL || 'gemini-nano-banana-2.1';
    const ready = Boolean(key && process.env.SUPABASE_SERVICE_ROLE_KEY);
    if (req.method === 'GET') return res.status(200).json({ok:true,configured:ready});
    if (!ready) throw httpError(503, 'AI is not configured yet. Manual editing works; ask your site administrator to configure the server.');
    const data = body(req);
    if (JSON.stringify(data).length > 3500000) throw httpError(413, 'References are too large. Use fewer or smaller images.');
    if (typeof data.prompt !== 'string' || !data.prompt.trim() || data.prompt.length > 4000) throw httpError(400, 'Enter art direction of 1–4,000 characters.');
    if (!Object.hasOwn(STYLES, data.style) || !ASPECTS.includes(data.aspect)) throw httpError(400, 'Choose a supported style and aspect ratio.');
    if (!Array.isArray(data.images) || data.images.length > 4) throw httpError(400, 'Use at most four reference images.');
    if (!/^#[0-9a-f]{6}$/i.test(data.background || '') || !/^#[0-9a-f]{6}$/i.test(data.accent || '')) throw httpError(400, 'Choose valid background and accent colors.');
    const images = data.images.map(imageInput);
    await rateLimit(req, 'collage:' + user.email, 10, 3600);
    const prompt = [STYLES[data.style], `Background palette ${data.background}; accent ${data.accent}.`, 'Create one composition. Do not add headlines, captions, watermarks or logos; these are added separately by the editor. Preserve the subjects of supplied references. Leave some negative space for a headline.', data.prompt.trim()].join('\n');
    const useGenerateContent = /flash-image|image-generation/i.test(model);
    let generated = null;
    if (useGenerateContent) {
      const parts = [{ text: prompt }, ...images.map(im => ({ inline_data: { mime_type: im.mime_type, data: im.data } }))];
      const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }),
        signal: AbortSignal.timeout(105000)
      });
      if (!upstream.ok) throw httpError(upstream.status === 429 ? 429 : 502, upstream.status === 429 ? 'AI quota is reached. Please try later or check your Google billing.' : 'Google could not generate this image. Check the server model, API access and billing, or adjust your prompt.');
      const result = await upstream.json();
      const candParts = (result.candidates || []).flatMap(c => (c.content && c.content.parts) || []);
      const imgPart = candParts.find(p => p.inlineData && p.inlineData.data && ['image/png','image/jpeg','image/webp'].includes(p.inlineData.mimeType));
      if (imgPart) generated = { mime_type: imgPart.inlineData.mimeType, data: imgPart.inlineData.data };
    } else {
      const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method:'POST', headers:{'Content-Type':'application/json','x-goog-api-key':key,'Api-Revision':'2026-05-20'},
        body:JSON.stringify({model,store:false,input:[{type:'text',text:prompt},...images],response_format:{type:'image',mime_type:'image/jpeg',aspect_ratio:data.aspect,image_size:'1K'}}),
        signal:AbortSignal.timeout(105000)
      });
      if (!upstream.ok) throw httpError(upstream.status === 429 ? 429 : 502, upstream.status === 429 ? 'AI quota is reached. Please try later or check your Google billing.' : 'Google could not generate this image. Check the server model, API access and billing, or adjust your prompt.');
      const result = await upstream.json();
      const outputs = (result.steps || []).filter(s=>s.type === 'model_output').flatMap(s=>s.content || []);
      generated = [...outputs, result.output_image].filter(Boolean).find(p=>p.data && ['image/png','image/jpeg','image/webp'].includes(p.mime_type));
    }
    if (!generated) throw httpError(422, 'AI returned no image. Try changing the prompt or reference images.');
    if (generated.data.length > 4000000) throw httpError(502, 'The generated image is too large. Please try a simpler composition.');
    return res.status(200).json({ok:true,image:{mimeType:generated.mime_type,data:generated.data}});
  } catch (err) {
    const status = err.status || 503;
    return res.status(status).json({ok:false,error:err.status ? err.message : 'AI could not finish. Please try again. Your design is unchanged.'});
  }
};
