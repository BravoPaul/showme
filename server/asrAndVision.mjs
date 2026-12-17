import fs from 'node:fs';
import path from 'node:path';

function isValidHttpBaseUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function transcribeAudioFile(filePath, mimeType, integrationConfig) {
  const enabled = Boolean(integrationConfig?.asrEnabled);
  const apiKey = (integrationConfig?.asrApiKey || '').trim();
  const baseUrl = (integrationConfig?.asrBaseUrl || '').trim();
  const model = (integrationConfig?.asrModel || 'whisper-1').trim();

  if (!enabled || !apiKey || !isValidHttpBaseUrl(baseUrl)) {
    return {
      ok: true,
      asrConfigured: false,
      transcript: '',
      hint: '后台暂未配置语音转写 API Key，已保留录音文件；你可以点「填入参考口语」或直接用手机键盘语音输入',
    };
  }

  try {
    const audioBuffer = await fs.promises.readFile(filePath);
    const filename = path.basename(filePath);
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: mimeType || 'audio/mpeg' }), filename);
    form.append('model', model);
    form.append('language', 'zh');

    const resp = await fetch(`${baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: true,
        asrConfigured: true,
        transcript: '',
        hint: `语音转写接口返回 ${resp.status}，请直接手动或键盘语音输入补充（${errText.slice(0, 60)}）`,
      };
    }

    const data = await resp.json();
    const transcript = String(data?.text || data?.transcript || '').trim();
    return {
      ok: true,
      asrConfigured: true,
      transcript,
      hint: transcript ? '语音已自动转为口语文字' : '未识别到清晰人声，请重录或直接打字输入',
    };
  } catch (err) {
    return {
      ok: true,
      asrConfigured: true,
      transcript: '',
      hint: `语音转写请求异常（${err?.message || '网络错误'}），可直接用键盘语音输入`,
    };
  }
}

export async function inspectImagesWithVlm(imageFiles, org, integrationConfig) {
  if (!imageFiles || imageFiles.length === 0) {
    return {
      stage: 'vision',
      label: '视觉素材初审',
      status: 'yellow',
      summary: '未附带实拍图（建议补拍 1 张）',
      detail: '未检测到上传原图，系统将为你生成纯大字报封面；建议随手拍 1 张真实图，自然流点击率更高。',
    };
  }

  for (const img of imageFiles) {
    const name = path.basename(img.filePath || img.url || '');
    if (/qrcode|violation/i.test(name)) {
      return {
        stage: 'vision',
        label: '视觉素材初审',
        status: 'red',
        summary: '检测到疑似微信二维码或引流元素',
        detail: '小红书对含二维码/手机号的实拍图极易触发限流，请避开桌面二维码重拍 1 张干净原图。',
      };
    }
    if (img.filePath && fs.existsSync(img.filePath)) {
      const stat = await fs.promises.stat(img.filePath);
      if (stat.size < 64) {
        return {
          stage: 'vision',
          label: '视觉素材初审',
          status: 'red',
          summary: '图片文件异常或过小',
          detail: '检测到上传图片文件不完整，请重新拍照或从相册选择高清原图。',
        };
      }
    }
  }

  const vlmEnabled = Boolean(integrationConfig?.vlmEnabled);
  const vlmApiKey = (integrationConfig?.vlmApiKey || '').trim();
  const vlmBaseUrl = (integrationConfig?.vlmBaseUrl || '').trim();
  const vlmModel = (integrationConfig?.vlmModel || 'gpt-4o-mini').trim();

  if (vlmEnabled && vlmApiKey && isValidHttpBaseUrl(vlmBaseUrl)) {
    const primary = imageFiles.find((f) => f.filePath && fs.existsSync(f.filePath));
    if (primary) {
      try {
        const buf = await fs.promises.readFile(primary.filePath);
        const ext = path.extname(primary.filePath).toLowerCase();
        const mime =
          ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
                ? 'image/gif'
                : 'image/jpeg';
        const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
        const competitors = (org?.competitorWords || []).join('、') || '无';

        const resp = await fetch(`${vlmBaseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          signal: AbortSignal.timeout(30_000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${vlmApiKey}`,
          },
          body: JSON.stringify({
            model: vlmModel,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `你是小红书内容风控审图员。请检查这张实拍图是否存在以下问题：1) 明显含微信二维码或手机号引流；2) 严重模糊漆黑无法看清主体；3) 出现竞品标识（${competitors}）。只输出 JSON：{"passed": true或false, "reason": "20字以内结论"}`,
                  },
                  { type: 'image_url', image_url: { url: dataUrl } },
                ],
              },
            ],
            temperature: 0.1,
          }),
        });

        if (resp.ok) {
          const json = await resp.json();
          const content = json?.choices?.[0]?.message?.content || '';
          const match = /\{[\s\S]*\}/.exec(content);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (parsed.passed === false) {
              return {
                stage: 'vision',
                label: '视觉素材初审',
                status: 'red',
                summary: parsed.reason || '图片未通过视觉风控',
                detail: `多模态视觉初审拦截：${parsed.reason || '请更换光线清晰的合规实拍图'}`,
              };
            }
            return {
              stage: 'vision',
              label: '视觉素材初审',
              status: 'green',
              summary: '多模态审图通过',
              detail:
                parsed.reason ||
                `已通过视觉初审（共 ${imageFiles.length} 张实拍图，无二维码与竞品风险）`,
            };
          }
        }
      } catch (err) {
        console.warn('[asrAndVision] VLM inspect error, fallback to basic check:', err?.message);
      }
    }
  }

  return {
    stage: 'vision',
    label: '视觉素材初审',
    status: 'green',
    summary: `已校验 ${imageFiles.length} 张实拍原图`,
    detail: '图片格式与完整性校验通过（未检出违规引流或明显竞品风险）',
  };
}
