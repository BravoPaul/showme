import crypto from 'node:crypto';

export function generateWecomCredentials() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const randStr = (len) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return {
    token: randStr(24),
    encodingAESKey: randStr(43),
  };
}

export function computeWecomSignature(token, timestamp, nonce, encryptStr) {
  const parts = [
    String(token || ''),
    String(timestamp || ''),
    String(nonce || ''),
    String(encryptStr || ''),
  ];
  parts.sort();
  return crypto.createHash('sha1').update(parts.join('')).digest('hex');
}

export function verifyWecomSignature(token, timestamp, nonce, encryptStr, expectedSignature) {
  if (!token || !expectedSignature) return false;
  const computed = computeWecomSignature(token, timestamp, nonce, encryptStr);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(String(expectedSignature).trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function pkcs7Unpad(buf) {
  if (!buf || buf.length === 0) {
    throw new Error('企微密文 PKCS#7 填充校验失败');
  }
  const pad = buf[buf.length - 1];
  if (pad < 1 || pad > 32 || pad > buf.length) {
    throw new Error('企微密文 PKCS#7 填充校验失败');
  }
  for (let i = buf.length - pad; i < buf.length; i += 1) {
    if (buf[i] !== pad) {
      throw new Error('企微密文 PKCS#7 填充校验失败');
    }
  }
  return buf.subarray(0, buf.length - pad);
}

function pkcs7Pad(buf, blockSize = 32) {
  let padLen = blockSize - (buf.length % blockSize);
  if (padLen === 0) padLen = blockSize;
  const padBuf = Buffer.alloc(padLen, padLen);
  return Buffer.concat([buf, padBuf]);
}

export function decryptWecomPayload(encodingAESKey, cipherBase64, expectedCorpId = '') {
  const cleanKey = String(encodingAESKey || '').trim();
  if (cleanKey.length !== 43) {
    throw new Error('EncodingAESKey 长度必须为 43 位');
  }
  const aesKey = Buffer.from(`${cleanKey}=`, 'base64');
  if (aesKey.length !== 32) {
    throw new Error('EncodingAESKey 解码后必须为 32 字节');
  }
  const iv = aesKey.subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
  decipher.setAutoPadding(false);

  const encryptedBuf = Buffer.from(String(cipherBase64 || '').trim(), 'base64');
  const decryptedPadded = Buffer.concat([decipher.update(encryptedBuf), decipher.final()]);
  const unpadded = pkcs7Unpad(decryptedPadded);

  if (unpadded.length < 20) {
    throw new Error('企微密文解密长度异常');
  }

  const msgLen = unpadded.readUInt32BE(16);
  if (20 + msgLen > unpadded.length) {
    throw new Error('企微密文消息长度越界');
  }

  const msg = unpadded.subarray(20, 20 + msgLen).toString('utf8');
  const receiveId = unpadded.subarray(20 + msgLen).toString('utf8');

  if (expectedCorpId && receiveId !== expectedCorpId.trim()) {
    throw new Error(`CorpID 不匹配（收到 ${receiveId || '空'}，期望 ${expectedCorpId}）`);
  }

  return { msg, receiveId };
}

export function encryptWecomPayload(encodingAESKey, plainText, corpId = '') {
  const cleanKey = String(encodingAESKey || '').trim();
  const aesKey = Buffer.from(`${cleanKey}=`, 'base64');
  if (aesKey.length !== 32) {
    throw new Error('EncodingAESKey 无效');
  }
  const iv = aesKey.subarray(0, 16);

  const random16 = crypto.randomBytes(16);
  const msgBuf = Buffer.from(String(plainText || ''), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(msgBuf.length, 0);
  const corpBuf = Buffer.from(String(corpId || ''), 'utf8');

  const raw = Buffer.concat([random16, lenBuf, msgBuf, corpBuf]);
  const padded = pkcs7Pad(raw, 32);

  const cipher = crypto.createCipheriv('aes-256-cbc', aesKey, iv);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
  return encrypted.toString('base64');
}

export function parseWecomXml(xmlStr) {
  const result = {};
  const str = String(xmlStr || '');
  const tags = [
    'ToUserName',
    'FromUserName',
    'CreateTime',
    'MsgType',
    'Content',
    'PicUrl',
    'MediaId',
    'Format',
    'MsgId',
    'AgentID',
    'Event',
    'EventKey',
    'Encrypt',
  ];

  for (const tag of tags) {
    const cdataRe = new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`);
    const cdataMatch = cdataRe.exec(str);
    if (cdataMatch) {
      result[tag] = cdataMatch[1];
      continue;
    }
    const plainRe = new RegExp(`<${tag}>([^<]*)<\\/${tag}>`);
    const plainMatch = plainRe.exec(str);
    if (plainMatch) {
      result[tag] = plainMatch[1].trim();
    }
  }
  return result;
}
