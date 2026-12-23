import { hashPassword, verifyPassword } from '../adminAuth.mjs';
import {
  exchangeWechatCode,
  exchangeWechatPhoneCode,
  signMpToken,
  verifyMpToken,
} from '../mpAuth.mjs';
import { createDefaultWecomConfig } from '../seedData.mjs';
import { isMpDevAuthAllowed } from '../env.mjs';
import { getRealBoundOpenIdForCreator, sanitizeCreatorForMp, sanitizeOrgForMp, sanitizeXhsPostForMp } from '../sanitizers.mjs';
import {
  ensureCreatorDailyData,
  getBeijingNow,
  getCreatorMaterialPoolStats,
  getCreatorMicroTaskBundleWithMeta,
  getTodayDateStr,
  isMcnOrg,
  maybeGenerateNextPostFromMaterialPool,
  sanitizeMicroTaskForCreator,
  submitMicroTaskInstantAndAdvance,
  swapMicroTaskOncePerDay,
  syncMaterialPoolState,
  withdrawReviewingMicroTask,
} from '../microTaskEngine.mjs';
import { skipPersonaDiscoveryTask } from '../services/personaDiscoveryService.mjs';
import { compileTasksForCreator } from '../compiler.mjs';
import {
  handleMultipartUpload,
  resolveLocalUploadPath,
  saveBase64Upload,
} from '../mediaUpload.mjs';
import { runFourStageQaPipeline } from '../qaPipeline.mjs';
import { parseAndValidateXhsReceipt } from '../xhsReceipt.mjs';
import { ensureWecomGuidedQrPoster, renderServerPoster } from '../posterRender.mjs';
import { buildPublishCelebrateMarkdown, sendWecomMarkdown } from '../wecom.mjs';
import { ensureCreatorBindPin } from '../wecomBotEngine.mjs';
import { normalizeCnMobile, provisionWecomMemberByMobile } from '../wecomAppClient.mjs';
import {
  buildZeroStartPotentialDiagnosis,
  cleanXhsAccountInput,
  fetchAndDiagnoseXhsAccount,
  isJustOneBatchEnabled,
} from '../services/justOneXhsService.mjs';
import { generateAccountPositioningPlan } from '../services/accountPlanEngine.mjs';
import { maybeEnhanceWithLlm, maybeRewriteWithLlm } from '../services/llmService.mjs';
import { addWorkLog, rebalanceOrgQuotasEvenly } from '../services/tokenService.mjs';
import {
  buildCreatorInboxSummary,
  buildMpWecomSyncPayload,
  ensureCreatorInboxList,
  resolveMpWecomQrUrl,
} from '../services/creatorInboxService.mjs';
import { getLocalAsrStatus, transcribeAudioFile } from '../asrAndVision.mjs';
import {
  bindCreatorToOpenId,
  formatBoundAccountsSummary,
  getActiveCreatorForOpenId,
  isOpenIdOrCreatorWechatBound,
  switchActiveCreatorForOpenId,
  syncOpenIdWechatBinding,
  unbindCreatorFromOpenId,
} from '../services/mpBindingService.mjs';
import { getClientIp, readBody, sendJson } from '../utils/http.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';

function isValidXhsAccountInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/https?:\/\/(?:www\.)?(?:xiaohongshu\.com|xhslink\.com)\//i.test(s)) return true;
  if (/(?:xiaohongshu\.com|xhslink\.com)\//i.test(s)) return true;
  const bare = s.replace(/^@+/, '');
  return /^[A-Za-z0-9._-]{4,36}$/.test(bare);
}

function isAsrReadyForMp(integrationConfig) {
  const local = getLocalAsrStatus();
  if (local?.available) return true;
  const ic = integrationConfig || {};
  return Boolean(ic.asrEnabled && String(ic.asrApiKey || '').trim());
}

function isMultiDeviceReviewCreator(creator) {
  return Boolean(creator && creator.allowMultiDeviceReview === true);
}

function getAuthedMpCreator(req, db) {
  const session = verifyMpToken(req.headers.authorization || '');
  if (!session) return { errorStatus: 401, error: '登录态失效，请重新打开小程序登录' };
  const creator = getActiveCreatorForOpenId(db, session.openid);
  return { openid: session.openid, creator };
}

export async function handleMpRoutes({ req, res, pathname, parsedUrl, store, mpAuthLimiter }) {
  if (!pathname.startsWith('/api/mp/')) return false;

  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'POST' && pathname === '/api/mp/auth/login') {
    const body = await readBody(req);
    const { openid, authMode } = await exchangeWechatCode(
      body.code,
      body.devOpenId,
      db.integrationConfig
    );
    const mpToken = signMpToken(openid);
    const creator = getActiveCreatorForOpenId(db, openid);
    const org = creator?.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const boundAccounts = formatBoundAccountsSummary(db, openid);

    const showDemo = authMode !== 'wechat_official' || isMpDevAuthAllowed();
    const demoCreators = showDemo
      ? db.creators
          .filter((c) => {
            if (c.accountType === 'platform_ai') return false;
            const existingOpenId = getRealBoundOpenIdForCreator(db, c.id);
            return !existingOpenId || existingOpenId === openid;
          })
          .slice(0, 6)
          .map((c) => ({
            id: c.id,
            name: c.name,
            roleTitle: c.roleTitle,
            orgName: c.orgName || '独立个人博主',
            xhsFollowers: c.xhsFollowers,
          }))
      : [];

    sendJson(res, 200, {
      mpToken,
      openid,
      authMode,
      bound: Boolean(creator),
      activeCreatorId: creator?.id || '',
      boundAccounts,
      onboardingStatus: creator ? creator.onboardingStatus || 'active' : null,
      onboardingActive: Boolean(creator && (!creator.onboardingStatus || creator.onboardingStatus === 'active')),
      creator: creator ? sanitizeCreatorForMp(creator, db) : null,
      org: sanitizeOrgForMp(org),
      demoCreators,
    });
    return true;
  }

  // ============ Public Org Lookup by Invite Code / QR Scene (v3.2.0 Module 0) ============
  if (req.method === 'GET' && pathname === '/api/mp/onboarding/org-by-code') {
    let rawCode = String(parsedUrl.searchParams.get('orgCode') || '').trim();
    const rawScene = String(parsedUrl.searchParams.get('scene') || '').trim();
    let orgIdSuffix = '';
    if (!rawCode && rawScene) {
      let decodedScene = rawScene;
      try {
        decodedScene = decodeURIComponent(rawScene);
      } catch {
        decodedScene = rawScene;
      }
      if (decodedScene.startsWith('o=')) {
        rawCode = decodedScene.slice(2).trim();
      } else if (decodedScene.startsWith('i=')) {
        orgIdSuffix = decodedScene.slice(2).trim();
      } else {
        rawCode = decodedScene.trim();
      }
    }
    if (!rawCode && !orgIdSuffix) {
      sendJson(res, 400, { error: '缺少机构码参数' });
      return true;
    }
    const matchedOrg = (db.organizations || []).find((o) => {
      if (o.id === 'org-individual') return false;
      if (rawCode && String(o.inviteToken || '').trim().toLowerCase() === rawCode.toLowerCase()) {
        return true;
      }
      if (orgIdSuffix && String(o.id || '').endsWith(orgIdSuffix)) {
        return true;
      }
      return false;
    });
    if (!matchedOrg) {
      sendJson(res, 404, { error: `机构码「${rawCode || orgIdSuffix}」无效或已停用` });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      org: {
        id: matchedOrg.id,
        orgName: matchedOrg.orgName,
        industry: matchedOrg.industry,
        orgType: matchedOrg.orgType === 'mcn' ? 'mcn' : 'enterprise_kos',
        onboardingMode:
          matchedOrg.onboardingConfig?.mode === 'mcn_blogger_goals' ||
          (!matchedOrg.onboardingConfig?.mode && matchedOrg.orgType === 'mcn')
            ? 'mcn_blogger_goals'
            : 'standard',
        inviteToken: matchedOrg.inviteToken,
      },
    });
    return true;
  }

  // ============ Existing Individual Creator -> Org Transfer Request (v3.2.0 Module 0 Edge Case 1) ============
  if (req.method === 'POST' && pathname === '/api/mp/onboarding/apply-org-transfer') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 404, { error: '尚未建档，请先完成入驻' });
      return true;
    }
    const body = await readBody(req);
    const orgCode = String(body.orgCode || '').trim();
    if (!orgCode) {
      sendJson(res, 400, { error: '缺少目标机构码' });
      return true;
    }
    const matchedOrg = (db.organizations || []).find(
      (o) =>
        o.id !== 'org-individual' &&
        String(o.inviteToken || '').trim().toLowerCase() === orgCode.toLowerCase()
    );
    if (!matchedOrg) {
      sendJson(res, 404, { error: `机构码「${orgCode}」无效，请向机构负责人核对` });
      return true;
    }
    const creator = auth.creator;
    if (creator.orgId === matchedOrg.id && creator.orgAdmissionStatus === 'approved') {
      sendJson(res, 200, {
        ok: true,
        alreadyMember: true,
        boundAccounts: formatBoundAccountsSummary(db, auth.openid),
        creator: sanitizeCreatorForMp(creator, db),
        org: sanitizeOrgForMp(matchedOrg),
      });
      return true;
    }
    if (creator.orgId === matchedOrg.id && creator.orgAdmissionStatus === 'pending_approval') {
      sendJson(res, 200, {
        ok: true,
        alreadyPending: true,
        boundAccounts: formatBoundAccountsSummary(db, auth.openid),
        creator: sanitizeCreatorForMp(creator, db),
        org: sanitizeOrgForMp(matchedOrg),
      });
      return true;
    }

    creator.entryType = 'org';
    creator.accountType = 'org_member';
    creator.orgId = matchedOrg.id;
    creator.orgName = matchedOrg.orgName;
    creator.orgAdmissionStatus = 'pending_approval';
    creator.onboardingStatus = 'pending_org_approval';
    creator.ownershipType = matchedOrg.contract?.defaultOwnership || 'employee_personal';
    delete creator.orgRemovedNotice;
    saveDb();
    sendJson(res, 200, {
      ok: true,
      pendingApproval: true,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(creator, db),
      org: sanitizeOrgForMp(matchedOrg),
    });
    return true;
  }

  // ============ New Blogger Onboarding & Reverse Account Positioning (v2.0.0) ============
  if (req.method === 'POST' && pathname === '/api/mp/onboarding/verify-org') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req);
    const orgCode = String(body.orgCode || '').trim();
    if (!orgCode) {
      sendJson(res, 400, { error: '请输入机构专属机构码' });
      return true;
    }
    const matchedOrg = (db.organizations || []).find(
      (o) =>
        o.id !== 'org-individual' &&
        String(o.inviteToken || '').trim().toLowerCase() === orgCode.toLowerCase()
    );
    if (!matchedOrg) {
      sendJson(res, 404, { error: `机构码「${orgCode}」无效，请向机构负责人核对` });
      return true;
    }
    const candidateName = String(body.name || '').trim();
    if (candidateName) {
      const boundSameName = (db.creators || []).find((c) => {
        if (c.accountType === 'platform_ai' || c.orgId !== matchedOrg.id) return false;
        if (String(c.name || '').trim() !== candidateName) return false;
        const existingOwner = getRealBoundOpenIdForCreator(db, c.id);
        return Boolean(existingOwner && existingOwner !== auth.openid);
      });
      if (boundSameName) {
        sendJson(res, 409, {
          error: `机构「${matchedOrg.orgName}」下已存在同名成员「${candidateName}」并已绑定其他微信；若本人换设备请联系运营后台解绑，或请加上区分后缀（如「${candidateName}-分店」）`,
        });
        return true;
      }
    }
    sendJson(res, 200, {
      ok: true,
      org: {
        id: matchedOrg.id,
        orgName: matchedOrg.orgName,
        industry: matchedOrg.industry,
        orgType: matchedOrg.orgType === 'mcn' ? 'mcn' : 'enterprise_kos',
        onboardingMode:
          matchedOrg.onboardingConfig?.mode === 'mcn_blogger_goals' ||
          (!matchedOrg.onboardingConfig?.mode && matchedOrg.orgType === 'mcn')
            ? 'mcn_blogger_goals'
            : 'standard',
      },
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/mp/onboarding/state') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const creator = auth.creator || null;
    const boundAccounts = formatBoundAccountsSummary(db, auth.openid);
    if (!creator) {
      sendJson(res, 200, {
        ok: true,
        hasDraft: false,
        activeCreatorId: '',
        boundAccounts,
        onboardingStatus: null,
        creator: null,
        org: null,
        wecomBind: buildMpWecomSyncPayload(null, db),
      });
      return true;
    }
    const hadPin = Boolean(creator.bindPin && /^\d{6}$/.test(String(creator.bindPin)));
    ensureCreatorBindPin(creator, db.creators);
    if (!hadPin) saveDb();
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const pluginQrUrl = resolveMpWecomQrUrl(db);
    const pluginQrPosterUrl = pluginQrUrl ? await ensureWecomGuidedQrPoster(pluginQrUrl) : '';
    sendJson(res, 200, {
      ok: true,
      hasDraft: true,
      activeCreatorId: creator.id,
      boundAccounts,
      onboardingStatus: creator.onboardingStatus || 'active',
      blueprintUnlocked: Boolean(creator.blueprintUnlocked),
      creator: sanitizeCreatorForMp(creator, db),
      org: sanitizeOrgForMp(org),
      wecomBind: buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl }),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/onboarding/submit') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req);
    const entryType = body.entryType === 'org' ? 'org' : 'individual';
    const name = String(body.name || '').trim();
    if (!name) {
      sendJson(res, 400, { error: '请填写你的姓名或昵称' });
      return true;
    }

    let matchedOrg = null;
    if (entryType === 'org') {
      const orgCode = String(body.orgCode || '').trim();
      if (!orgCode) {
        sendJson(res, 400, { error: '请输入合作机构发放的机构码' });
        return true;
      }
      matchedOrg = (db.organizations || []).find(
        (o) =>
          o.id !== 'org-individual' &&
          String(o.inviteToken || '').trim().toLowerCase() === orgCode.toLowerCase()
      );
      if (!matchedOrg) {
        sendJson(res, 404, { error: `机构码「${orgCode}」无效，请向机构负责人核对` });
        return true;
      }
    } else {
      matchedOrg = (db.organizations || []).find((o) => o.id === 'org-individual') || null;
      if (!matchedOrg) {
        matchedOrg = {
          id: 'org-individual',
          orgName: 'ShowMe 个人创作者孵化营',
          inviteToken: 'individual-pool',
          industry: '多元个人IP',
          coreSellingPoints: ['真实生活经验', '大白话避坑种草'],
          seoKeywords: ['真实体验', '避坑清单'],
          forbiddenWords: ['根治', '100%有效', '全网第一'],
          competitorWords: [],
          contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
          contract: {
            contractNo: 'SM-INDIVIDUAL-POOL',
            tierName: '个人创作者孵化池',
            seatLimit: 9999,
            monthlyFee: 0,
            monthlyTokenPool: 0,
            remainingTokenPool: 0,
            billingModel: 'subscription_plus_revshare',
            defaultOwnership: 'individual_owned',
            revShare: { creator: 70, org: 0, platform: 30 },
            startDate: getTodayDateStr(),
            endDate: '2099-12-31',
            status: 'active',
            monthlyGmvEstimate: 0,
            platformSettleAmount: 0,
            settlementStatus: 'settled',
          },
          commentInsights: [],
          wecomConfig: createDefaultWecomConfig(),
        };
        db.organizations.push(matchedOrg);
      }
    }

    const hasXhsAccount = Boolean(body.hasXhsAccount);
    const xhsAccountInput = cleanXhsAccountInput(body.xhsAccountInput || body.xhsAccountId || '');
    if (hasXhsAccount && !xhsAccountInput) {
      sendJson(res, 400, { error: '请填写你的小红书号（唯一 ID）或个人主页分享链接' });
      return true;
    }
    if (hasXhsAccount && !isValidXhsAccountInput(body.xhsAccountInput || body.xhsAccountId || xhsAccountInput)) {
      sendJson(res, 400, { error: '请输入有效的小红书主页链接或小红书号（英文/数字/下划线/小数点）' });
      return true;
    }

    const onboardingMode =
      matchedOrg?.onboardingConfig?.mode ||
      (entryType === 'org' && matchedOrg?.orgType === 'mcn' ? 'mcn_blogger_goals' : 'standard');
    const isBloggerGoalsMode = onboardingMode === 'mcn_blogger_goals';

    const rawGoals =
      body.bloggerGoals && typeof body.bloggerGoals === 'object' ? body.bloggerGoals : {};
    const targetFollowers = String(rawGoals.targetFollowers || '').trim().slice(0, 40);
    const targetMonthlyAdIncome = String(rawGoals.targetMonthlyAdIncome || '').trim().slice(0, 40);
    const liveStreamPlan = String(rawGoals.liveStreamPlan || '').trim().slice(0, 40);

    let occupationCategory = String(body.occupationCategory || '').trim() || '其他行业';
    let occupationDetail = String(body.occupationDetail || '').trim();
    let strengths = Array.isArray(body.strengths)
      ? body.strengths.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 7)
      : [];
    const rawBounds = body.boundaries && typeof body.boundaries === 'object' ? body.boundaries : {};
    let boundaries;

    if (isBloggerGoalsMode) {
      if (!targetFollowers) {
        sendJson(res, 400, { error: '请选择或填写你的小红书粉丝目标' });
        return true;
      }
      if (!targetMonthlyAdIncome) {
        sendJson(res, 400, { error: '请选择或填写你的月广告收入目标' });
        return true;
      }
      if (!liveStreamPlan) {
        sendJson(res, 400, { error: '请选择你对私域直播的规划意愿' });
        return true;
      }
      occupationCategory = matchedOrg?.onboardingConfig?.defaultNiche || '护肤/内容创作者';
      occupationDetail = occupationDetail || matchedOrg?.industry || '签约博主';
      strengths = strengths.length > 0 ? strengths : ['目标驱动型签约博主'];
      boundaries = {
        canShowFace: Boolean(rawBounds.canShowFace),
        canRecordVoice: true,
        canShootWorkplace: false,
      };
    } else {
      if (!occupationDetail) {
        sendJson(res, 400, { error: '请填写你的具体职业或岗位（1 行即可）' });
        return true;
      }
      if (strengths.length === 0) {
        sendJson(res, 400, { error: '请至少选择 1 项你的特长或外在亮点' });
        return true;
      }
      boundaries = {
        canShowFace: Boolean(rawBounds.canShowFace),
        canRecordVoice: Boolean(rawBounds.canRecordVoice ?? true),
        canShootWorkplace: Boolean(rawBounds.canShootWorkplace),
      };
    }
    const rawPhoneInput = String(body.contactPhone || body.mobile || '').trim();
    const contactPhone = normalizeCnMobile(rawPhoneInput);
    if (rawPhoneInput && !/^1[3-9]\d{9}$/.test(contactPhone)) {
      sendJson(res, 400, { error: '请输入正确的 11 位中国大陆手机号码' });
      return true;
    }
    const nowLabel = getBeijingNow().label;

    const onboardingProfile = {
      mode: onboardingMode,
      occupationCategory,
      occupationDetail,
      strengths,
      boundaries,
      ...(isBloggerGoalsMode
        ? {
            bloggerGoals: {
              targetFollowers,
              targetMonthlyAdIncome,
              liveStreamPlan,
            },
          }
        : {}),
      submittedAt: nowLabel,
    };

    const isAddAccount = Boolean(body.addAccount);
    // Org employee shortcut: if operator already pre-created & activated this org member (match by phone or exact name),
    // bind immediately and jump straight into daily tasks (never show personal diagnosis/unlock flow!).
    if (entryType === 'org') {
      const orgCandidates = (db.creators || []).filter((c) => {
        if (c.accountType === 'platform_ai' || c.orgId !== matchedOrg.id) return false;
        const existingOwner = getRealBoundOpenIdForCreator(db, c.id);
        if (isAddAccount && existingOwner === auth.openid) return false;
        return !existingOwner || existingOwner === auth.openid;
      });
      const matchedPrePlanned =
        (contactPhone && !isAddAccount
          ? orgCandidates.find(
              (c) =>
                normalizeCnMobile(c.contactInfo) === contactPhone ||
                normalizeCnMobile(c.wecomMobile) === contactPhone
            )
          : contactPhone && isAddAccount
            ? orgCandidates.find(
                (c) =>
                  (normalizeCnMobile(c.contactInfo) === contactPhone ||
                    normalizeCnMobile(c.wecomMobile) === contactPhone) &&
                  String(c.name || '').trim() === name
              )
            : null) ||
        orgCandidates.find((c) => String(c.name || '').trim() === name) ||
        null;

      if (matchedPrePlanned && (matchedPrePlanned.onboardingStatus || 'active') === 'active') {
        matchedPrePlanned.entryType = 'org';
        matchedPrePlanned.onboardingProfile = onboardingProfile;
        if (hasXhsAccount && xhsAccountInput) {
          matchedPrePlanned.hasXhsAccount = true;
          matchedPrePlanned.xhsAccountId = xhsAccountInput;
        }
        if (contactPhone) {
          matchedPrePlanned.contactInfo = contactPhone;
          matchedPrePlanned.wecomMobile = contactPhone;
        }
        matchedPrePlanned.blueprintUnlocked = true;
        ensureCreatorBindPin(matchedPrePlanned, db.creators);
        bindCreatorToOpenId(db, auth.openid, matchedPrePlanned.id, { setActive: true });
        await ensureCreatorDailyData(matchedPrePlanned, matchedOrg, db);
        saveDb();

        const pluginQrUrl = resolveMpWecomQrUrl(db);
        const pluginQrPosterUrl = pluginQrUrl ? await ensureWecomGuidedQrPoster(pluginQrUrl) : '';
        sendJson(res, 200, {
          ok: true,
          matchedPrePlannedOrgCreator: true,
          fastDiagnosisDone: true,
          onboardingStatus: 'active',
          blueprintUnlocked: true,
          activeCreatorId: matchedPrePlanned.id,
          boundAccounts: formatBoundAccountsSummary(db, auth.openid),
          creator: sanitizeCreatorForMp(matchedPrePlanned, db),
          org: sanitizeOrgForMp(matchedOrg),
          wecomBind: buildMpWecomSyncPayload(matchedPrePlanned, db, { pluginQrPosterUrl }),
        });
        return true;
      }

      // Guard against silent clone when a same-name org member is already bound to another WeChat
      const boundSameName = (db.creators || []).find((c) => {
        if (c.accountType === 'platform_ai' || c.orgId !== matchedOrg.id) return false;
        if (String(c.name || '').trim() !== name) return false;
        const existingOwner = getRealBoundOpenIdForCreator(db, c.id);
        return Boolean(existingOwner && existingOwner !== auth.openid);
      });
      if (boundSameName) {
        sendJson(res, 409, {
          error: `机构「${matchedOrg.orgName}」下已存在同名成员「${name}」并已绑定其他微信；若本人换设备请联系运营后台解绑，或请加上区分后缀（如「${name}-分店」）`,
        });
        return true;
      }

      // Whitelist pre-added member (Option A): skip admission approval, complete icebreaker -> stay pending_plan for platform matrix planning
      if (matchedPrePlanned) {
        matchedPrePlanned.name = name;
        matchedPrePlanned.avatarText = sliceChars(name, 0, 1);
        matchedPrePlanned.entryType = 'org';
        matchedPrePlanned.accountType = 'org_member';
        matchedPrePlanned.orgAdmissionStatus = 'approved';
        matchedPrePlanned.roleTitle = `${occupationDetail} · 机构矩阵号`;
        matchedPrePlanned.niche = `${occupationCategory} / ${occupationDetail}`;
        matchedPrePlanned.hasXhsAccount = hasXhsAccount;
        if (hasXhsAccount && xhsAccountInput) {
          matchedPrePlanned.xhsAccountId = xhsAccountInput;
        }
        if (contactPhone) {
          matchedPrePlanned.contactInfo = contactPhone;
          matchedPrePlanned.wecomMobile = contactPhone;
        }
        matchedPrePlanned.onboardingProfile = onboardingProfile;
        matchedPrePlanned.onboardingStatus =
          matchedPrePlanned.onboardingStatus === 'plan_sent' ? 'plan_sent' : 'pending_plan';
        matchedPrePlanned.blueprintUnlocked = true;
        matchedPrePlanned.xhsDiagnosis = hasXhsAccount
          ? {
              status: 'fetching',
              fetchedAt: nowLabel,
              rawInput: xhsAccountInput,
              auntieTitle: '专属内容官 · 账号现状分析报告',
              overallScore: 0,
              scoreAvailable: false,
              headlineVerdict: '正在分析你的主页历史笔记，马上生成报告…',
              pastStyleSummary: '正在读取你的小红书主页与近期笔记，请稍等几秒…',
              weaknesses: [],
              improvementSuggestions: [],
              accountDecision: 'upgrade_existing',
            }
          : buildZeroStartPotentialDiagnosis(matchedPrePlanned);
        var matchedWhitelistCreator = matchedPrePlanned;
      }
    }

    let creator =
      typeof matchedWhitelistCreator !== 'undefined' && matchedWhitelistCreator
        ? matchedWhitelistCreator
        : isAddAccount
          ? null
          : auth.creator;
    const isReusingUnconfirmed = Boolean(
      creator && creator.onboardingStatus && creator.onboardingStatus !== 'active'
    );

    if (typeof matchedWhitelistCreator !== 'undefined' && matchedWhitelistCreator) {
      // Already hydrated from whitelist org record above; skip creating a duplicate c-ob creator
    } else if (isReusingUnconfirmed) {
      creator.name = name;
      creator.avatarText = sliceChars(name, 0, 1);
      creator.entryType = entryType;
      creator.accountType = entryType === 'org' ? 'org_member' : 'individual';
      creator.ownershipType =
        entryType === 'org'
          ? matchedOrg.contract?.defaultOwnership || 'employee_personal'
          : 'individual_owned';
      creator.orgId = matchedOrg.id;
      creator.orgName = matchedOrg.orgName;
      creator.orgAdmissionStatus = entryType === 'org' ? 'pending_approval' : 'approved';
      creator.roleTitle = `${occupationDetail} · ${entryType === 'org' ? '机构矩阵号' : '个人博主'}`;
      creator.niche = `${occupationCategory} / ${occupationDetail}`;
      creator.hasXhsAccount = hasXhsAccount;
      creator.xhsAccountId = hasXhsAccount ? xhsAccountInput : '';
      if (contactPhone) {
        creator.contactInfo = contactPhone;
        creator.wecomMobile = contactPhone;
      }
      creator.onboardingProfile = onboardingProfile;
      creator.onboardingStatus = entryType === 'org' ? 'pending_org_approval' : 'pending_plan';
      creator.blueprintUnlocked = entryType === 'org';
      if (isBloggerGoalsMode) {
        creator.memories = Array.isArray(creator.memories) ? creator.memories : [];
        creator.memories = creator.memories.filter((m) => m.source !== '入驻目标破冰');
        creator.memories.unshift({
          id: makeId('m-goals'),
          category: '商业偏好',
          content: `博主成长目标：粉丝 ${targetFollowers}｜月广告收入 ${targetMonthlyAdIncome}｜私域直播：${liveStreamPlan}｜出镜底线：${boundaries.canShowFace ? '可以露脸出镜' : '不露脸（手部/产品/桌面实拍）'}`,
          source: '入驻目标破冰',
          learnedAt: nowLabel,
        });
      }
      if (entryType === 'org') {
        const keepCompletedSameXhs =
          creator.xhsDiagnosis?.status === 'completed' &&
          Array.isArray(creator.xhsDiagnosis?.recentNotesSample) &&
          creator.xhsDiagnosis.recentNotesSample.length > 0 &&
          (!xhsAccountInput ||
            String(creator.xhsDiagnosis.rawInput || '').trim().toLowerCase() ===
              String(xhsAccountInput).trim().toLowerCase() ||
            String(creator.xhsDiagnosis.profileSnapshot?.redId || '').trim().toLowerCase() ===
              String(xhsAccountInput).trim().toLowerCase());
        creator.xhsDiagnosis = keepCompletedSameXhs ? creator.xhsDiagnosis : null;
      } else {
        creator.xhsDiagnosis = hasXhsAccount
          ? {
              status: 'fetching',
              fetchedAt: nowLabel,
              rawInput: xhsAccountInput,
              auntieTitle: '专属内容官 · 账号现状分析报告',
              overallScore: 0,
              scoreAvailable: false,
              headlineVerdict: '正在分析你的主页历史笔记，马上生成报告…',
              pastStyleSummary: '正在读取你的小红书主页与近期笔记，请稍等几秒…',
              weaknesses: [],
              improvementSuggestions: [],
              accountDecision: 'upgrade_existing',
            }
          : buildZeroStartPotentialDiagnosis(creator);
      }
    } else {
      const registerBonus = entryType === 'org' ? 0 : Number(db.tokenRules?.registerBonus || 0);
      creator = {
        id: makeId('c-ob'),
        name,
        avatarText: sliceChars(name, 0, 1),
        avatarBg: entryType === 'org' ? 'from-rose-500 to-orange-400' : 'from-amber-500 to-rose-500',
        roleTitle: `${occupationDetail} · ${entryType === 'org' ? '机构矩阵号' : '个人博主'}`,
        accountType: entryType === 'org' ? 'org_member' : 'individual',
        entryType,
        orgAdmissionStatus: entryType === 'org' ? 'pending_approval' : 'approved',
        ownershipType:
          entryType === 'org'
            ? matchedOrg.contract?.defaultOwnership || 'employee_personal'
            : 'individual_owned',
        orgId: matchedOrg.id,
        orgName: matchedOrg.orgName,
        niche: `${occupationCategory} / ${occupationDetail}`,
        personaNotes: '',
        hasXhsAccount,
        xhsHandle: hasXhsAccount ? `@${name}` : `@${name}的起号计划`,
        xhsAccountId: hasXhsAccount ? xhsAccountInput : '',
        contactInfo: contactPhone,
        wecomMobile: contactPhone,
        profileCompleted: Boolean(hasXhsAccount && xhsAccountInput && contactPhone),
        onboardingStatus: entryType === 'org' ? 'pending_org_approval' : 'pending_plan',
        blueprintUnlocked: entryType === 'org',
        onboardingProfile,
        xhsDiagnosis:
          entryType === 'org'
            ? null
            : hasXhsAccount
              ? {
                  status: 'fetching',
                  fetchedAt: nowLabel,
                  rawInput: xhsAccountInput,
                  auntieTitle: '在小红书摸爬滚打 8 年的操盘老阿姨 · 账号把脉报表',
                  overallScore: 0,
                  scoreAvailable: false,
                  headlineVerdict: '老阿姨正在一帧帧扒你的主页历史笔记，马上出诊断…',
                  pastStyleSummary: '正在读取你的小红书主页与近期笔记，请稍等几秒…',
                  weaknesses: [],
                  improvementSuggestions: [],
                  accountDecision: 'upgrade_existing',
                }
              : null,
        accountPlan: null,
        agentName: `${name}的个人智能助理`,
        agentSlogan: '每天 3 分钟拍图说大实话，稳步打造高信任个人IP',
        understandingScore: 45,
        xhsFollowers: 0,
        xhsBoundQr: false,
        publishStrategy: 'mvp_assist',
        inviteCode: `${sliceChars(name, 0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
        invitedCount: 0,
        tokenBalance: registerBonus,
        dailyFreeClaimedDate: '',
        orgTokenQuota: 0,
        orgTokenUsed: 0,
        tokenLedger:
          registerBonus > 0
            ? [
                {
                  id: makeId('tl-reg'),
                  time: nowLabel,
                  delta: registerBonus,
                  reason: '新博主注册入驻奖励',
                  balanceAfter: registerBonus,
                },
              ]
            : [],
        revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
        taskExecution: { weeklyAssigned: 5, weeklyCompleted: 0, lastActive: `${nowLabel}（完成破冰入驻）` },
        weeklyWorkLogs: [
          {
            id: makeId('wl-ob'),
            time: nowLabel,
            type: 'generate',
            summary: '完成新博主第 0 步破冰建档，进入账号定位规划队列',
            impact: '待运营下发规划书',
          },
        ],
        publicPitch: {
          monthlyIncomeText: '账号定位规划中',
          whatAgentDoes: '量身定制账号定位规划书，每日推送 3 分钟底线适配任务。',
          whatHumanDoes: '按自身底线每天 3 分钟交付真实素材。',
          dailyMinutes: '每天约 3 分钟',
          ownerBio: `${entryType === 'org' ? matchedOrg.orgName : '个人博主'} · ${occupationDetail}`,
        },
        memories: isBloggerGoalsMode
          ? [
              {
                id: makeId('m-goals'),
                category: '商业偏好',
                content: `博主成长目标：粉丝 ${targetFollowers}｜月广告收入 ${targetMonthlyAdIncome}｜私域直播：${liveStreamPlan}｜出镜底线：${boundaries.canShowFace ? '可以露脸出镜' : '不露脸（手部/产品/桌面实拍）'}`,
                source: '入驻目标破冰',
                learnedAt: nowLabel,
              },
            ]
          : [
              {
                id: makeId('m-ob'),
                category: '破冰画像',
                content: `职业：${occupationCategory} - ${occupationDetail}；亮点：${strengths.join('、')}`,
                source: '第 0 步破冰',
                learnedAt: nowLabel,
              },
            ],
      };
      ensureCreatorBindPin(creator, db.creators);
      creator.loginAccount = `mp${creator.bindPin}`;
      creator.loginPassword = '123456';
      creator.loginPasswordHash = hashPassword('123456');
      creator.defaultReviewMode = 'manual';
      creator._manualColdStartV9 = true;
      db.creators.push(creator);
    }

    const isPendingOrgAdmission =
      entryType === 'org' && creator.orgAdmissionStatus === 'pending_approval';
    if (!isPendingOrgAdmission && !hasXhsAccount && !creator.xhsDiagnosis) {
      creator.xhsDiagnosis = buildZeroStartPotentialDiagnosis(creator);
    }

    bindCreatorToOpenId(db, auth.openid, creator.id, { setActive: true });

    // Fast 6s synchronous JustOneAPI diagnosis for existing XHS accounts (NEVER run for pending org applicants!)
    const targetCreatorId = creator.id;
    const isTestEnv =
      process.env.NODE_ENV === 'test' ||
      process.execArgv.includes('--test') ||
      process.argv.some((a) => String(a).includes('.test.'));
    const hasExplicitTestToken = Boolean(db.integrationConfig?.justOneApiToken);
    const batchEnabled = isJustOneBatchEnabled(db.integrationConfig);
    let fastDiagnosisDone = isPendingOrgAdmission || !hasXhsAccount;
    if (
      !isPendingOrgAdmission &&
      hasXhsAccount &&
      xhsAccountInput &&
      (!isTestEnv || hasExplicitTestToken || !batchEnabled)
    ) {
      const diagPromise = fetchAndDiagnoseXhsAccount({
        rawInput: xhsAccountInput,
        creator,
        db,
        integrationConfig: db.integrationConfig,
        llmConfig: db.llmConfig,
      })
        .then((diagnosis) => {
          const liveDb = store.getDb();
          const liveCreator = (liveDb.creators || []).find((c) => c.id === targetCreatorId);
          if (!liveCreator) return;
          liveCreator.xhsDiagnosis = diagnosis;
          if (diagnosis?.profileSnapshot?.nickname) {
            liveCreator.xhsHandle = `@${diagnosis.profileSnapshot.nickname}`;
          }
          if (diagnosis?.profileSnapshot?.redId) {
            liveCreator.xhsAccountId = diagnosis.profileSnapshot.redId;
          }
          if (diagnosis?.profileSnapshot?.followersText) {
            const parsedNum = Number(
              String(diagnosis.profileSnapshot.followersText).replace(/[^\d]/g, '')
            );
            if (Number.isFinite(parsedNum) && parsedNum > 0) {
              liveCreator.xhsFollowers = parsedNum;
            }
          }
          store.save();
          return diagnosis;
        })
        .catch((err) => {
          console.warn('[onboarding diagnose failed]:', err?.message);
          return null;
        });

      if (entryType === 'individual') {
        const raced = await Promise.race([
          diagPromise.then((d) => ({ done: true, d })),
          new Promise((resolve) => setTimeout(() => resolve({ done: false, d: null }), 6500)),
        ]);
        if (raced?.done) fastDiagnosisDone = true;
      }
    }

    // Generate an initial draft plan immediately (so Web Admin always has an actionable draft)
    const siblingCreators = (db.creators || []).filter(
      (c) => c.id !== creator.id && c.orgId === matchedOrg.id && c.accountType !== 'platform_ai'
    );
    creator.accountPlan = await generateAccountPositioningPlan({
      creator,
      org: matchedOrg,
      siblingCreators,
      llmConfig: null, // deterministic instant draft; live LLM runs on unlock or admin generation
      knowledgeBase: db.knowledgeBase,
    });
    saveDb();

    const pluginQrUrl = resolveMpWecomQrUrl(db);
    const pluginQrPosterUrl = pluginQrUrl ? await ensureWecomGuidedQrPoster(pluginQrUrl) : '';

    sendJson(res, 200, {
      ok: true,
      fastDiagnosisDone,
      onboardingStatus: creator.onboardingStatus,
      pendingOrgApproval: creator.entryType === 'org' && creator.orgAdmissionStatus === 'pending_approval',
      blueprintUnlocked: Boolean(creator.blueprintUnlocked),
      activeCreatorId: creator.id,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(creator, db),
      org: sanitizeOrgForMp(matchedOrg),
      wecomBind: buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl }),
    });
    return true;
  }

  // Dual-Track "解锁更有价值的内容": Individual -> instant AI+KB hope blueprint; Org -> human matrix review
  if (req.method === 'POST' && pathname === '/api/mp/onboarding/unlock-blueprint') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先完成第 0 步破冰信息' });
      return true;
    }
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const nowLabel = getBeijingNow().label;
    creator.blueprintUnlocked = true;

    if (creator.entryType === 'individual') {
      const plan = await generateAccountPositioningPlan({
        creator,
        org,
        siblingCreators: [],
        llmConfig: db.llmConfig,
        knowledgeBase: db.knowledgeBase,
      });
      plan.status = 'sent';
      plan.sentAt = nowLabel;
      creator.accountPlan = plan;
      if (creator.onboardingStatus !== 'active') {
        creator.onboardingStatus = 'plan_sent';
      }
      saveDb();
      sendJson(res, 200, {
        ok: true,
        mode: 'instant_ai',
        onboardingStatus: creator.onboardingStatus,
        creator: sanitizeCreatorForMp(creator),
      });
      return true;
    }

    // Organization employee -> stays in pending_plan for real human operator matrix refinement
    if (!creator.accountPlan) {
      const siblings = (db.creators || []).filter(
        (c) => c.id !== creator.id && c.orgId === creator.orgId && c.accountType !== 'platform_ai'
      );
      creator.accountPlan = await generateAccountPositioningPlan({
        creator,
        org,
        siblingCreators: siblings,
        llmConfig: db.llmConfig,
        knowledgeBase: db.knowledgeBase,
      });
    }
    saveDb();
    sendJson(res, 200, {
      ok: true,
      mode: 'org_human_review',
      onboardingStatus: creator.onboardingStatus || 'pending_plan',
      creator: sanitizeCreatorForMp(creator),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/onboarding/bind-wecom-phone') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先完成入驻破冰步骤' });
      return true;
    }
    const creator = auth.creator;
    const body = await readBody(req);
    let purePhone = '';

    if (body.phoneCode) {
      const exRes = await exchangeWechatPhoneCode(db.integrationConfig, body.phoneCode);
      if (!exRes.ok || !exRes.purePhoneNumber) {
        sendJson(res, 400, { error: exRes.error || '微信手机号获取失败，请改用手动输入手机号' });
        return true;
      }
      purePhone = exRes.purePhoneNumber;
    } else if (body.mobile) {
      purePhone = normalizeCnMobile(body.mobile);
    }

    if (!purePhone || purePhone.length !== 11) {
      sendJson(res, 400, { error: '请输入有效的 11 位中国大陆手机号' });
      return true;
    }

    creator.wecomMobile = purePhone;
    if (!creator.contactInfo) creator.contactInfo = purePhone;

    const provisionRes = await provisionWecomMemberByMobile(db.wecomAppConfig, {
      creatorId: creator.id,
      name: creator.name,
      mobile: purePhone,
    });
    if (provisionRes.ok && provisionRes.wecomUserId) {
      creator.wecomUserId = provisionRes.wecomUserId;
      db.wecomBindings = db.wecomBindings || {};
      db.wecomBindings[provisionRes.wecomUserId] = creator.id;
    }
    syncOpenIdWechatBinding(db, auth.openid, {
      wecomMobile: purePhone,
      ...(provisionRes.ok && provisionRes.wecomUserId ? { wecomUserId: provisionRes.wecomUserId } : {}),
    });
    saveDb();

    const pluginQrUrl = resolveMpWecomQrUrl(db);
    const pluginQrPosterUrl = pluginQrUrl ? await ensureWecomGuidedQrPoster(pluginQrUrl) : '';
    const wecomSyncPayload = buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl });
    sendJson(res, 200, {
      ok: true,
      mobile: purePhone,
      autoProvisioned: Boolean(provisionRes.ok),
      provisionMode: provisionRes.mode || 'subscribe_mobile_match',
      provisionNote: provisionRes.reason || '',
      ...wecomSyncPayload,
      wecomSync: wecomSyncPayload,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/onboarding/confirm-wechat-friend') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const addedAt = getBeijingNow().label;
    syncOpenIdWechatBinding(db, auth.openid, {
      wechatFriendAdded: true,
      wechatFriendAddedAt: addedAt,
    });
    saveDb();
    const pluginQrUrl = resolveMpWecomQrUrl(db);
    const pluginQrPosterUrl = pluginQrUrl ? await ensureWecomGuidedQrPoster(pluginQrUrl) : '';
    sendJson(res, 200, {
      ok: true,
      wecomSync: buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl }),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/mp/inbox') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 200, { ok: true, items: [], unreadCount: 0, pendingPopupItem: null });
      return true;
    }
    sendJson(res, 200, { ok: true, ...buildCreatorInboxSummary(auth.creator) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/inbox/read-all') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const nowLabel = getBeijingNow().label;
    for (const item of ensureCreatorInboxList(creator)) {
      item.read = true;
      item.popupDismissed = true;
      item.readAt = item.readAt || nowLabel;
    }
    if (creator.profileDriftAlert) {
      if (creator.profileDriftAlert.signature) {
        creator.dismissedDriftSignature = creator.profileDriftAlert.signature;
      }
      creator.profileDriftAlert = null;
    }
    saveDb();
    sendJson(res, 200, { ok: true, ...buildCreatorInboxSummary(creator) });
    return true;
  }

  const inboxAckMatch = /^\/api\/mp\/inbox\/([^/]+)\/ack$/.exec(pathname);
  if (req.method === 'POST' && inboxAckMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const body = await readBody(req);
    const action = body.action === 'dismiss_popup' ? 'dismiss_popup' : 'mark_read';
    const msgId = decodeURIComponent(inboxAckMatch[1]);
    if (msgId.startsWith('drift:')) {
      if (action === 'mark_read' && creator.profileDriftAlert) {
        if (creator.profileDriftAlert.signature) {
          creator.dismissedDriftSignature = creator.profileDriftAlert.signature;
        }
        creator.profileDriftAlert = null;
      }
    } else {
      const target = ensureCreatorInboxList(creator).find((it) => it && it.id === msgId);
      if (target) {
        target.popupDismissed = true;
        if (action === 'mark_read') {
          target.read = true;
          target.readAt = target.readAt || getBeijingNow().label;
        }
      }
    }
    saveDb();
    sendJson(res, 200, { ok: true, ...buildCreatorInboxSummary(creator) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/onboarding/respond-plan') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先完成入驻破冰' });
      return true;
    }
    const creator = auth.creator;
    const body = await readBody(req);
    const action = body.action === 'request_revision' ? 'request_revision' : 'confirm';
    const nowLabel = getBeijingNow().label;

    if (!creator.accountPlan) {
      sendJson(res, 400, { error: '你的专属《账号起号规划书》正在定制中，请稍候' });
      return true;
    }

    if (action === 'request_revision') {
      const feedback = String(body.feedback || '').trim();
      if (!feedback) {
        sendJson(res, 400, { error: '请用 1 句话写下你想微调的地方' });
        return true;
      }
      const cleanFeedback = sliceChars(feedback, 0, 200);
      // Individual bloggers get instant AI+KB revision on the spot (no waiting in human queue)
      if (creator.entryType === 'individual') {
        const org = creator.orgId
          ? db.organizations.find((o) => o.id === creator.orgId) || null
          : null;
        const revised = await generateAccountPositioningPlan({
          creator,
          org,
          siblingCreators: [],
          llmConfig: db.llmConfig,
          knowledgeBase: db.knowledgeBase,
          revisionHint: cleanFeedback,
        });
        revised.status = 'sent';
        revised.sentAt = nowLabel;
        revised.revisionRequestNote = cleanFeedback;
        revised.revisionRequestedAt = nowLabel;
        creator.accountPlan = revised;
        creator.onboardingStatus = 'plan_sent';
        saveDb();
        sendJson(res, 200, {
          ok: true,
          mode: 'instant_ai_revised',
          onboardingStatus: creator.onboardingStatus,
          creator: sanitizeCreatorForMp(creator),
        });
        return true;
      }

      creator.onboardingStatus = 'revision_requested';
      creator.accountPlan.status = 'revision_requested';
      creator.accountPlan.revisionRequestNote = cleanFeedback;
      creator.accountPlan.revisionRequestedAt = nowLabel;
      saveDb();
      sendJson(res, 200, {
        ok: true,
        mode: 'org_human_review',
        onboardingStatus: creator.onboardingStatus,
        creator: sanitizeCreatorForMp(creator),
      });
      return true;
    }

    // Confirm plan and unlock tailored boundary-safe daily micro-tasks
    creator.onboardingStatus = 'active';
    creator.accountPlan.status = 'confirmed';
    creator.accountPlan.confirmedAt = nowLabel;
    if (creator.accountPlan.positioningTitle) {
      creator.niche = creator.accountPlan.positioningTitle;
    }
    if (creator.accountPlan.whatWeBuild) {
      creator.personaNotes = creator.accountPlan.whatWeBuild;
    }
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    await ensureCreatorDailyData(creator, org, db);
    saveDb();

    sendJson(res, 200, {
      ok: true,
      onboardingStatus: creator.onboardingStatus,
      creator: sanitizeCreatorForMp(creator),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/onboarding/backfill-xhs') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const body = await readBody(req);
    const rawBackfill = String(body.xhsAccountId || '').trim();
    const xhsAccountId = cleanXhsAccountInput(rawBackfill);
    const rawHandle = String(body.xhsHandle || '').trim();
    if (!xhsAccountId) {
      sendJson(res, 400, { error: '请填写注册好的小红书号（唯一 ID）' });
      return true;
    }
    if (!isValidXhsAccountInput(rawBackfill) && !isValidXhsAccountInput(xhsAccountId)) {
      sendJson(res, 400, { error: '请输入有效的小红书主页链接或小红书号（英文/数字/下划线/小数点）' });
      return true;
    }
    const creator = auth.creator;
    creator.xhsAccountId = xhsAccountId;
    creator.hasXhsAccount = true;
    if (rawHandle) {
      creator.xhsHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
    }
    creator.profileCompleted = true;
    saveDb();
    sendJson(res, 200, {
      ok: true,
      creator: sanitizeCreatorForMp(creator, db),
    });
    return true;
  }

  // ============ Monthly 1x Official Persona/Nickname Optimization (v2.4.0) ============
  if (req.method === 'POST' && pathname === '/api/mp/onboarding/request-persona-optimize') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const body = await readBody(req);
    const note = sliceChars(
      String(body.note || body.feedback || '请帮我重新打磨小红书昵称与简介人设').trim(),
      0,
      200
    );
    const bj = getBeijingNow();
    const currentMonth = bj.dateStr.slice(0, 7);
    const extraCredits = Number(creator.extraPersonaRefineCredits || 0);
    const usedFreeThisMonth = creator.monthlyPersonaOptimizeMonth === currentMonth;
    if (usedFreeThisMonth && extraCredits <= 0) {
      sendJson(res, 429, {
        error: '本月 1 次免费人设/昵称精修额度已用完，下月 1 日自动恢复（也可在「我的」用 50 积分兑换额外精修额度）',
        quotaRemaining: 0,
        month: currentMonth,
      });
      return true;
    }

    const nowLabel = bj.label;
    if (usedFreeThisMonth) {
      creator.extraPersonaRefineCredits = Math.max(0, extraCredits - 1);
    } else {
      creator.monthlyPersonaOptimizeMonth = currentMonth;
    }
    creator.profileDriftAlert = null;

    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;

    if (creator.entryType === 'individual') {
      const revised = await generateAccountPositioningPlan({
        creator,
        org,
        siblingCreators: [],
        llmConfig: db.llmConfig,
        knowledgeBase: db.knowledgeBase,
        revisionHint: note,
      });
      revised.status = 'confirmed';
      revised.sentAt = nowLabel;
      revised.confirmedAt = nowLabel;
      revised.revisionRequestNote = note;
      revised.revisionRequestedAt = nowLabel;
      creator.accountPlan = revised;
      creator.personaOptimizeRequest = {
        requestedAt: nowLabel,
        month: currentMonth,
        note,
        status: 'completed',
      };
    } else {
      creator.personaOptimizeRequest = {
        requestedAt: nowLabel,
        month: currentMonth,
        note,
        status: 'pending',
      };
      if (creator.accountPlan) {
        creator.accountPlan.optimizationRequested = true;
        creator.accountPlan.revisionRequestNote = note;
        creator.accountPlan.revisionRequestedAt = nowLabel;
      }
    }

    saveDb();
    const remainingAfter =
      (creator.monthlyPersonaOptimizeMonth === currentMonth ? 0 : 1) +
      Number(creator.extraPersonaRefineCredits || 0);
    sendJson(res, 200, {
      ok: true,
      quotaRemaining: remainingAfter,
      month: currentMonth,
      mode: creator.entryType === 'individual' ? 'instant_ai_optimized' : 'queued_for_team',
      creator: sanitizeCreatorForMp(creator, db),
    });
    return true;
  }

  // ============ Cancel Org Pending Approval / Resolve Org Removal (v2.5.0) ============
  if (
    req.method === 'POST' &&
    (pathname === '/api/mp/onboarding/cancel-org-application' ||
      pathname === '/api/mp/onboarding/resolve-org-removal')
  ) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const body = await readBody(req);
    const action = body.action === 'reenter_org' ? 'reenter_org' : 'switch_individual';
    const nowLabel = getBeijingNow().label;

    creator.orgId = undefined;
    creator.orgName = undefined;
    creator.orgRemovedNotice = null;
    creator.accountType = 'individual';
    creator.entryType = 'individual';
    creator.ownershipType = 'individual_owned';

    if (action === 'reenter_org') {
      creator.orgAdmissionStatus = 'none';
      creator.onboardingStatus = 'pending_plan';
      creator.blueprintUnlocked = false;
      saveDb();
      sendJson(res, 200, {
        ok: true,
        action: 'reenter_org',
        nextRoute: '/pages/onboarding/index?edit=1&step=1&reenterOrg=1',
        creator: sanitizeCreatorForMp(creator, db),
      });
      return true;
    }

    creator.orgAdmissionStatus = 'approved';
    const plan = await generateAccountPositioningPlan({
      creator,
      org: null,
      siblingCreators: [],
      llmConfig: db.llmConfig,
      knowledgeBase: db.knowledgeBase,
    });
    plan.status = 'sent';
    plan.sentAt = nowLabel;
    creator.accountPlan = plan;
    creator.blueprintUnlocked = true;
    creator.onboardingStatus = 'plan_sent';
    saveDb();
    sendJson(res, 200, {
      ok: true,
      action: 'switch_individual',
      nextRoute: '/pages/onboarding/index',
      creator: sanitizeCreatorForMp(creator, db),
    });
    return true;
  }

  // ============ Points Redemption Closed Loop (v2.5.0) ============
  if (req.method === 'POST' && pathname === '/api/mp/points/redeem') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const body = await readBody(req);
    const perkKey = String(body.perkKey || '').trim();
    const PERK_CATALOG = {
      extra_persona_refine: {
        cost: 50,
        title: '额外昵称与人设精修 1 次',
        instant: true,
      },
      hot_topic_pack: {
        cost: 100,
        title: '热点爆款加更排稿包 1 篇',
        instant: false,
      },
      deep_1v1_audit: {
        cost: 200,
        title: '1v1 主页深度诊断复盘',
        instant: false,
      },
    };
    const perk = PERK_CATALOG[perkKey];
    if (!perk) {
      sendJson(res, 400, { error: '请选择有效的积分兑换权益项' });
      return true;
    }
    const currentBalance = Number(creator.tokenBalance || 0);
    if (currentBalance < perk.cost) {
      sendJson(res, 400, {
        error: `当前积分不足（需 ${perk.cost} 积分，你当前有 ${currentBalance} 积分）`,
      });
      return true;
    }
    const nowLabel = getBeijingNow().label;
    creator.tokenBalance = currentBalance - perk.cost;
    creator.tokenLedger = Array.isArray(creator.tokenLedger) ? creator.tokenLedger : [];
    creator.tokenLedger.unshift({
      id: makeId('tl'),
      time: nowLabel,
      delta: -perk.cost,
      reason: `积分兑换：${perk.title}`,
      pool: 'personal',
    });
    creator.tokenLedger = creator.tokenLedger.slice(0, 50);

    if (perkKey === 'extra_persona_refine') {
      creator.extraPersonaRefineCredits = Number(creator.extraPersonaRefineCredits || 0) + 1;
    }
    const redemption = {
      id: makeId('rdm'),
      perkKey,
      title: perk.title,
      cost: perk.cost,
      status: perk.instant ? 'fulfilled' : 'pending_fulfill',
      createdAt: nowLabel,
    };
    creator.pointRedemptions = Array.isArray(creator.pointRedemptions) ? creator.pointRedemptions : [];
    creator.pointRedemptions.unshift(redemption);
    creator.pointRedemptions = creator.pointRedemptions.slice(0, 30);

    saveDb();
    sendJson(res, 200, {
      ok: true,
      redemption,
      creator: sanitizeCreatorForMp(creator, db),
    });
    return true;
  }

  // ============ Dismiss Soft Profile Drift Alert (v2.4.0) ============
  if (req.method === 'POST' && pathname === '/api/mp/onboarding/dismiss-drift-alert') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    if (creator.profileDriftAlert?.signature) {
      creator.dismissedDriftSignature = creator.profileDriftAlert.signature;
    }
    creator.profileDriftAlert = null;
    saveDb();
    sendJson(res, 200, {
      ok: true,
      creator: sanitizeCreatorForMp(creator, db),
    });
    return true;
  }

  // ============ Multi-Account Management (1 OpenID -> N XHS Accounts, v3.9.0) ============
  if (req.method === 'GET' && pathname === '/api/mp/auth/accounts') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const boundAccounts = formatBoundAccountsSummary(db, auth.openid);
    const activeCreator = auth.creator || null;
    sendJson(res, 200, {
      ok: true,
      activeCreatorId: activeCreator?.id || '',
      boundAccounts,
      wechatBound: activeCreator ? isOpenIdOrCreatorWechatBound(db, activeCreator) : Boolean(db.mpUsers?.[auth.openid]?.wechatFriendAdded),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/auth/switch-account') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req);
    const targetId = String(body.creatorId || '').trim();
    if (!targetId) {
      sendJson(res, 400, { error: '请选择要切换的小红书账号' });
      return true;
    }
    const { creator: target } = switchActiveCreatorForOpenId(db, auth.openid, targetId);
    const org = target.orgId
      ? db.organizations.find((o) => o.id === target.orgId) || null
      : null;
    if (!target.onboardingStatus || target.onboardingStatus === 'active') {
      await ensureCreatorDailyData(target, org, db);
    }
    saveDb();
    sendJson(res, 200, {
      ok: true,
      activeCreatorId: target.id,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      onboardingStatus: target.onboardingStatus || 'active',
      onboardingActive: !target.onboardingStatus || target.onboardingStatus === 'active',
      creator: sanitizeCreatorForMp(target, db),
      org: sanitizeOrgForMp(org),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/auth/unbind') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const targetCreatorId = String(body?.creatorId || '').trim();
    const unbindAll = Boolean(body?.unbindAll);
    const result = unbindCreatorFromOpenId(db, auth.openid, targetCreatorId, { unbindAll });
    saveDb();
    sendJson(res, 200, {
      ok: true,
      removedIds: result.removedIds,
      activeCreatorId: result.activeCreatorId,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/auth/bind') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req);
    const mode = body.mode || 'org';

    if (mode === 'demo') {
      const canUseDemo = String(auth.openid || '').startsWith('mp-dev-') || isMpDevAuthAllowed();
      if (!canUseDemo) {
        sendJson(res, 403, { error: '正式微信环境不支持免密演示账号绑定，请使用账号密码或 6 位绑定码登录' });
        return true;
      }
      const target =
        db.creators.find((c) => c.id === body.demoCreatorId) ||
        db.creators.find((c) => c.accountType === 'org_member') ||
        db.creators[0];
      if (!target) {
        sendJson(res, 404, { error: '未找到示范测试账号' });
        return true;
      }
      const existingOwner = getRealBoundOpenIdForCreator(db, target.id);
      if (existingOwner && existingOwner !== auth.openid) {
        sendJson(res, 409, {
          error: '该博主账号已被其他微信绑定，请使用你自己的 6 位专属绑定码登录',
        });
        return true;
      }
      bindCreatorToOpenId(db, auth.openid, target.id, { setActive: true });
      saveDb();
      const org = target.orgId
        ? db.organizations.find((o) => o.id === target.orgId) || null
        : null;
      sendJson(res, 200, {
        activeCreatorId: target.id,
        boundAccounts: formatBoundAccountsSummary(db, auth.openid),
        creator: sanitizeCreatorForMp(target, db),
        org: sanitizeOrgForMp(org),
        tasks: db.tasks.filter((t) => t.creatorId === target.id),
      });
      return true;
    }

    const name = String(body.name || '').trim();
    if (!name) {
      sendJson(res, 400, { error: '请填写你的姓名或昵称' });
      return true;
    }

    const inviteCode = String(body.inviteCode || '').trim();
    let matchedOrg = null;
    if (mode === 'org') {
      if (!inviteCode) {
        sendJson(res, 400, { error: '请输入企业团队口令（如 shanye-2026）' });
        return true;
      }
      matchedOrg = db.organizations.find(
        (o) => o.inviteToken.toLowerCase() === inviteCode.toLowerCase()
      );
      if (!matchedOrg) {
        sendJson(res, 404, { error: `未找到团队口令「${inviteCode}」，请向企业管理员核对` });
        return true;
      }
      const currentMembers = db.creators.filter(
        (c) => c.accountType === 'org_member' && c.orgId === matchedOrg.id
      );
      if (currentMembers.length >= matchedOrg.contract.seatLimit) {
        sendJson(res, 400, {
          error: `「${matchedOrg.orgName}」席位已满（${currentMembers.length}/${matchedOrg.contract.seatLimit}），请联系管理员扩容`,
        });
        return true;
      }

      // Guard against silent clone when a same-name org member is already bound to another WeChat
      const boundSameName = (db.creators || []).find((c) => {
        if (c.accountType === 'platform_ai' || c.orgId !== matchedOrg.id) return false;
        if (String(c.name || '').trim() !== name) return false;
        const existingOwner = getRealBoundOpenIdForCreator(db, c.id);
        return Boolean(existingOwner && existingOwner !== auth.openid);
      });
      if (boundSameName) {
        sendJson(res, 409, {
          error: `机构「${matchedOrg.orgName}」下已存在同名成员「${name}」并已绑定其他微信；若本人换设备请联系运营后台解绑，或请加上区分后缀（如「${name}-分店」）`,
        });
        return true;
      }
    }

    const niche = String(body.niche || matchedOrg?.industry || '护肤测评 / 成分避坑').trim();
    const xhsHandle = String(body.xhsHandle || `@${name}的真实记录`).trim();
    const isOrgMember = Boolean(matchedOrg);
    const nowLabel = getBeijingNow().label;

    const newCreator = {
      id: makeId('c-mp'),
      name,
      avatarText: sliceChars(name, 0, 1),
      avatarBg: isOrgMember ? 'from-rose-500 to-orange-400' : 'from-amber-500 to-rose-500',
      roleTitle: isOrgMember ? `${niche} · 员工号` : `${niche} · 个人博主`,
      accountType: isOrgMember ? 'org_member' : 'individual',
      ownershipType: isOrgMember ? matchedOrg.contract.defaultOwnership : 'individual_owned',
      orgId: isOrgMember ? matchedOrg.id : undefined,
      orgName: isOrgMember ? matchedOrg.orgName : undefined,
      agentName: `${name}的个人智能助理`,
      agentSlogan: '每天 3 分钟拍图说大实话，稳步冲刺千粉解锁外单收益',
      understandingScore: 36,
      xhsHandle,
      xhsFollowers: Math.max(0, Number(body.followers || 0)),
      xhsBoundQr: false,
      publishStrategy: 'mvp_assist',
      inviteCode: `${sliceChars(name, 0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
      invitedCount: 0,
      tokenBalance: isOrgMember ? 0 : db.tokenRules.registerBonus,
      dailyFreeClaimedDate: '',
      orgTokenQuota: 0,
      orgTokenUsed: 0,
      tokenLedger: [],
      revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
      taskExecution: { weeklyAssigned: 5, weeklyCompleted: 0, lastActive: nowLabel },
      weeklyWorkLogs: [
        {
          id: makeId('wl'),
          time: nowLabel,
          type: 'generate',
          summary: '通过微信小程序入驻并生成首张每日 3 分钟原子任务卡',
          impact: '助理已就位',
        },
      ],
      publicPitch: {
        monthlyIncomeText: '冲刺千粉商业化门槛中',
        whatAgentDoes: '每天推送傻瓜式拍图与语音指令，3 分钟成稿过 4 道质检。',
        whatHumanDoes: '每天拍 1 张原图 + 说 1 句大实话。',
        dailyMinutes: '每天约 3 分钟',
        ownerBio: `${isOrgMember ? matchedOrg.orgName : '独立博主'} · ${niche}`,
      },
      memories: [
        {
          id: makeId('m'),
          category: '人设标签',
          content: `${isOrgMember ? `加入「${matchedOrg.orgName}」` : '独立/平移博主'}，主攻方向：${niche}`,
          source: '小程序建档',
          learnedAt: nowLabel,
        },
      ],
    };

    ensureCreatorBindPin(newCreator, db.creators);
    newCreator.loginAccount = `mp${newCreator.bindPin}`;
    newCreator.loginPassword = '123456';
    newCreator.loginPasswordHash = hashPassword('123456');
    newCreator.defaultReviewMode = 'manual';
    newCreator._manualColdStartV9 = true;

    db.creators.push(newCreator);
    if (isOrgMember) rebalanceOrgQuotasEvenly(db, matchedOrg.id);

    const compiled = compileTasksForCreator(newCreator, matchedOrg, db.methodology, 2);
    db.tasks = [...compiled, ...db.tasks];
    bindCreatorToOpenId(db, auth.openid, newCreator.id, { setActive: true });
    saveDb();

    sendJson(res, 200, {
      activeCreatorId: newCreator.id,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(newCreator, db),
      org: sanitizeOrgForMp(matchedOrg),
      tasks: compiled,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/auth/account-login') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req);
    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    if (!account || !password) {
      sendJson(res, 400, { error: '请输入运营分配的登录账号和密码' });
      return true;
    }
    const lowerAccount = account.toLowerCase();
    const limitKey = `mp-acc:${getClientIp(req)}:${lowerAccount}`;
    const rate = mpAuthLimiter.check(limitKey);
    if (!rate.allowed) {
      sendJson(res, 429, { error: `尝试次数过多，请 ${rate.retryAfterSec} 秒后再试` });
      return true;
    }

    const target = (db.creators || []).find(
      (c) =>
        c.accountType !== 'platform_ai' &&
        (String(c.loginAccount || '').trim().toLowerCase() === lowerAccount ||
          String(c.contactInfo || '').trim().toLowerCase() === lowerAccount)
    );
    if (!target) {
      mpAuthLimiter.recordFailure(limitKey);
      sendJson(res, 401, { error: '未找到该博主账号，请核对或联系运营' });
      return true;
    }
    const passwordOk = target.loginPasswordHash
      ? verifyPassword(password, target.loginPasswordHash)
      : Boolean(target.loginPassword && target.loginPassword === password);
    if (!passwordOk) {
      mpAuthLimiter.recordFailure(limitKey);
      sendJson(res, 401, { error: '登录密码不正确，请联系运营核对或重置' });
      return true;
    }
    const existingOwner = getRealBoundOpenIdForCreator(db, target.id);
    if (!isMultiDeviceReviewCreator(target) && existingOwner && existingOwner !== auth.openid) {
      sendJson(res, 409, {
        error: '该博主账号已绑定其他微信设备，如需更换手机请联系运营在后台解绑',
      });
      return true;
    }

    mpAuthLimiter.reset(limitKey);
    bindCreatorToOpenId(db, auth.openid, target.id, { setActive: true });
    const org = target.orgId
      ? db.organizations.find((o) => o.id === target.orgId) || null
      : null;
    await ensureCreatorDailyData(target, org, db);
    saveDb();
    sendJson(res, 200, {
      activeCreatorId: target.id,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(target, db),
      org: sanitizeOrgForMp(org),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/auth/bind-pin') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req);
    const pin = String(body.pin || '').trim();
    if (!/^\d{6}$/.test(pin)) {
      sendJson(res, 400, { error: '请输入 6 位数字专属绑定码' });
      return true;
    }

    const limitKey = `mp-pin:${getClientIp(req)}`;
    const rate = mpAuthLimiter.check(limitKey);
    if (!rate.allowed) {
      sendJson(res, 429, { error: `绑定尝试过于频繁，请 ${rate.retryAfterSec} 秒后再试` });
      return true;
    }

    const target = db.creators.find((c) => c.bindPin === pin);
    if (!target) {
      mpAuthLimiter.recordFailure(limitKey);
      sendJson(res, 404, { error: `未找到绑定码「${pin}」对应的创作者档案` });
      return true;
    }
    const existingOwner = getRealBoundOpenIdForCreator(db, target.id);
    if (!isMultiDeviceReviewCreator(target) && existingOwner && existingOwner !== auth.openid) {
      sendJson(res, 409, {
        error: '该专属绑定码已被其他微信绑定，如需更换设备请联系运营后台解绑',
      });
      return true;
    }

    mpAuthLimiter.reset(limitKey);
    bindCreatorToOpenId(db, auth.openid, target.id, { setActive: true });
    const org = target.orgId
      ? db.organizations.find((o) => o.id === target.orgId) || null
      : null;
    await ensureCreatorDailyData(target, org, db);
    saveDb();
    sendJson(res, 200, {
      activeCreatorId: target.id,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(target, db),
      org: sanitizeOrgForMp(org),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/auth/demo-preview') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const target =
      (db.creators || []).find(
        (c) => c.accountType !== 'platform_ai' && c.allowMultiDeviceReview === true
      ) ||
      (db.creators || []).find((c) => c.id === 'c-3' && c.accountType !== 'platform_ai');
    if (!target) {
      sendJson(res, 404, { error: '当前暂未开放示例体验账号' });
      return true;
    }
    bindCreatorToOpenId(db, auth.openid, target.id, { setActive: true });
    const org = target.orgId
      ? db.organizations.find((o) => o.id === target.orgId) || null
      : null;
    await ensureCreatorDailyData(target, org, db);
    saveDb();
    sendJson(res, 200, {
      demoMode: true,
      activeCreatorId: target.id,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(target, db),
      org: sanitizeOrgForMp(org),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/mp/today') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 200, { bound: false });
      return true;
    }

    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const boundAccounts = formatBoundAccountsSummary(db, auth.openid);
    if (creator.onboardingStatus && creator.onboardingStatus !== 'active') {
      sendJson(res, 200, {
        bound: true,
        activeCreatorId: creator.id,
        boundAccounts,
        onboardingIncomplete: true,
        onboardingStatus: creator.onboardingStatus,
        creator: sanitizeCreatorForMp(creator, db),
        org: sanitizeOrgForMp(org),
        microSummary: {
          tokenBalance: Number(creator.tokenBalance || 0),
          materialPoolCount: 0,
          approvedTodayCount: 0,
          reviewingTodayCount: 0,
          totalApprovedAllTime: 0,
          earnedTokensToday: 0,
        },
      });
      return true;
    }
    const todayStr = getTodayDateStr();
    let dirty = false;

    let creatorTasks = db.tasks.filter((t) => t.creatorId === creator.id);
    let todayTask =
      creatorTasks.find(
        (t) =>
          t.dayShort === '加更任务' &&
          (t.status === 'pending_input' || t.status === 'draft_ready')
      ) ||
      creatorTasks.find(
        (t) =>
          t.status === 'published' &&
          (t.publishedDate === todayStr || String(t.publishedAt || '').startsWith(todayStr))
      ) ||
      creatorTasks.find((t) => t.status === 'pending_input' || t.status === 'draft_ready');

    if (!todayTask) {
      const compiled = compileTasksForCreator(creator, org, db.methodology, 1);
      db.tasks = [...compiled, ...db.tasks];
      todayTask = compiled[0];
      creatorTasks = db.tasks.filter((t) => t.creatorId === creator.id);
      dirty = true;
    }

    const historyTasks = creatorTasks.filter((t) => t.status === 'published').slice(0, 10);

    const commentInsights = org
      ? (org.commentInsights || []).filter(
          (ci) => ci.creatorName === creator.name || org.commentInsights.length <= 5
        )
      : [
          {
            id: 'ci-ind-1',
            creatorName: creator.name,
            noteTitle: todayTask?.draft?.title || '日常笔记',
            commenter: '成分党小周',
            content: '混油敏感皮能直接用吗？会不会搓泥呀',
            intent: '选型咨询',
            sentiment: 'neutral',
            time: '刚刚',
            replied: false,
          },
        ];

    const targetFollowers = 1000;
    const followers = creator.xhsFollowers || 0;
    const revShare = org?.contract?.revShare || { creator: 50, org: 30, platform: 20 };
    const hadPin = Boolean(creator.bindPin && /^\d{6}$/.test(String(creator.bindPin)));
    ensureCreatorBindPin(creator, db.creators);
    if (!hadPin) dirty = true;

    if (
      Number(creator.tokenBalance || 0) > 0 &&
      (!Array.isArray(creator.tokenLedger) || creator.tokenLedger.length === 0)
    ) {
      creator.tokenLedger = [
        {
          id: makeId('tl-init'),
          time: creator.onboardingProfile?.submittedAt || getBeijingNow().label,
          delta: Number(creator.tokenBalance),
          reason: '新博主入驻奖励积分',
          balanceAfter: Number(creator.tokenBalance),
        },
      ];
      dirty = true;
    }

    const { bundle: microBundle, mutated } = await getCreatorMicroTaskBundleWithMeta(creator, org, db);
    if (dirty || mutated) {
      saveDb();
    }

    sendJson(res, 200, {
      bound: true,
      activeCreatorId: creator.id,
      boundAccounts,
      todayStr,
      creator: sanitizeCreatorForMp(creator, db),
      org: sanitizeOrgForMp(org),
      todayTask: todayTask ? sanitizeMicroTaskForCreator(todayTask, db) : null,
      historyTasks: historyTasks.map((t) => sanitizeMicroTaskForCreator(t, db)),
      commentInsights,
      microSummary: {
        tokenBalance: microBundle.tokenBalance,
        materialPoolCount: microBundle.materialPoolCount,
        approvedTodayCount: microBundle.approvedTodayCount,
        reviewingTodayCount: microBundle.reviewingTodayCount,
        mandatorySubmittedToday: microBundle.mandatorySubmittedToday,
        totalApprovedAllTime: microBundle.totalApprovedAllTime,
        earnedTokensToday: microBundle.earnedTokensToday,
        counts: microBundle.counts,
      },
      quickReplies: (db.methodology.commentPlaybook || []).flatMap((item) =>
        (item.examples || []).slice(0, 2).map((text) => ({
          intent: item.intent,
          text,
        }))
      ),
      wecomSync: buildMpWecomSyncPayload(creator, db),
      inboxSummary: buildCreatorInboxSummary(creator),
      progress: {
        followers,
        targetFollowers,
        remainingFollowers: Math.max(0, targetFollowers - followers),
        followerPct: Math.min(100, Math.round((followers / targetFollowers) * 100)),
        unlockedExternalAds: followers >= targetFollowers,
        weeklyCompleted: creator.taskExecution?.weeklyCompleted || 0,
        weeklyAssigned: creator.taskExecution?.weeklyAssigned || 5,
        todayPublished:
          todayTask?.status === 'published' &&
          (todayTask.publishedDate === todayStr ||
            String(todayTask.publishedAt || '').startsWith(todayStr)),
      },
      revShare,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/tasks/new-daily') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const compiled = compileTasksForCreator(creator, org, db.methodology, 1);
    if (compiled[0]) {
      compiled[0].dayShort = '加更任务';
      compiled[0].dateLabel = '今日推荐时段发布';
      compiled[0].generationMode = 'material_task';
      compiled[0].status = 'pending_input';
      compiled[0].promptForUser =
        compiled[0].promptForUser ||
        '随手拍 1 张真实工作或产品实拍图，用语音说 1 句你最想吐槽或分享的大实话。';
    }
    db.tasks = [...compiled, ...db.tasks];
    saveDb();
    sendJson(res, 200, { task: compiled[0] });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/upload/base64') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const body = await readBody(req, 22 * 1024 * 1024);
    const category = body.category === 'audio' ? 'audio' : 'images';
    const uploaded = await saveBase64Upload({
      base64Data: body.base64Data || body.data || '',
      filename: body.filename || (category === 'audio' ? 'voice.mp3' : 'photo.jpg'),
      mimeType: body.mimeType || (category === 'audio' ? 'audio/mpeg' : 'image/jpeg'),
      category,
    });

    if (category === 'audio') {
      const asrReady = isAsrReadyForMp(db.integrationConfig);
      sendJson(res, 200, {
        ok: true,
        url: uploaded.url,
        filename: uploaded.filename,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
        durationSec: Math.max(1, Math.round(Number(body.durationSec || 1))),
        transcript: '',
        asrConfigured: asrReady,
        hint: asrReady
          ? '语音已保存，提交任务后将后台自动转写'
          : '语音已保存，提交后运营将直接 1.0x 试听原声',
      });
      return true;
    }

    sendJson(res, 200, {
      ok: true,
      url: uploaded.url,
      filename: uploaded.filename,
      size: uploaded.size,
      mimeType: uploaded.mimeType,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/upload/image') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const uploaded = await handleMultipartUpload(req, 'images');
    sendJson(res, 200, {
      url: uploaded.url,
      filename: uploaded.filename,
      size: uploaded.size,
      mimeType: uploaded.mimeType,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/upload/audio') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    const uploaded = await handleMultipartUpload(req, 'audio');
    const asrReady = isAsrReadyForMp(db.integrationConfig);
    sendJson(res, 200, {
      url: uploaded.url,
      filename: uploaded.filename,
      size: uploaded.size,
      transcript: '',
      asrConfigured: asrReady,
      hint: asrReady
        ? '语音已保存，提交任务后将后台自动转写'
        : '语音已保存，提交后运营将直接 1.0x 试听原声',
    });
    return true;
  }

  // [LEGACY DEPRECATED v1.0 db.tasks routes — production uses db.microTasks + db.xhsPosts]
  const mpSubmitMatch = /^\/api\/mp\/tasks\/([^/]+)\/submit-material$/.exec(pathname);
  if (req.method === 'POST' && mpSubmitMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const taskIdx = db.tasks.findIndex(
      (t) => t.id === mpSubmitMatch[1] && t.creatorId === auth.creator.id
    );
    if (taskIdx === -1) {
      sendJson(res, 404, { error: '未找到该任务' });
      return true;
    }

    const body = await readBody(req);
    const task = db.tasks[taskIdx];
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;

    const userInputText = String(body.userInputText || task.userInputText || '').trim();
    const userImageUrls = Array.isArray(body.userImageUrls)
      ? body.userImageUrls.map(String).filter(Boolean).slice(0, 3)
      : task.userImageUrls || [];

    const rawOverrideBody = typeof body.rawDraftBody === 'string' ? body.rawDraftBody.trim() : '';
    let initialBody = rawOverrideBody;
    let dynamicTitle = task.draft.title;
    let dynamicAltTitles = task.draft.alternativeTitles || [];
    let dynamicCoverHeadline = task.draft.coverHeadline;

    if (!initialBody) {
      const llmBody = await maybeEnhanceWithLlm(db, creator, task, userInputText);
      if (llmBody) {
        initialBody = llmBody;
      } else if (userInputText) {
        const roleShort = (creator.roleTitle || '一线顾问').split('·')[0].trim();
        const primaryKw = (org?.seoKeywords?.[0] || task.draft?.tags?.[0] || '真实体验').replace(/^#/, '');
        const sellPoint = org?.coreSellingPoints?.[0] || '成分老实不玩虚的';
        const shortQuote = userInputText.replace(/\s+/g, ' ').slice(0, 18);
        initialBody = [
          `无广开麦！作为${roleShort}，刚顺手实测完说几句大实话`,
          `${userInputText}`,
          ``,
          `顺手帮大家划个重点（少交点智商税）：`,
          `1）真实肤感比吹上天的宣传词靠谱多了，这款主打「${sellPoint}」`,
          `2）如果你是冲着 #${primaryKw} 来的，别乱叠一堆猛药，先精简 2~3 步把状态稳住`,
          `3）丑话说在前头：挑肤质、对香精或质地有执念的，还是先局部试清楚再决定`,
          ``,
          `👇 评论区直接报你现在的肤质和困扰，我抽空挨个回`,
        ].join('\n');
        dynamicTitle = `无广实测｜${shortQuote}（${roleShort}说句大实话）`;
        dynamicAltTitles = [
          dynamicTitle,
          `顶锅盖聊聊 ${primaryKw}：${shortQuote}`,
          task.draft.title,
        ];
        dynamicCoverHeadline = `${sliceChars(primaryKw, 0, 6)} / ${sliceChars(shortQuote, 0, 9)} / 实拍大实话`;
      } else {
        initialBody = task.draft.body;
      }
    }

    const imageFiles = userImageUrls.map((url) => ({
      url,
      filePath: resolveLocalUploadPath(url),
    }));

    const sameOrgCreatorIds = new Set(
      org ? db.creators.filter((c) => c.orgId === org.id).map((c) => c.id) : [creator.id]
    );
    const annotatedTasks = db.tasks.map((t) => ({
      ...t,
      _sameOrg: sameOrgCreatorIds.has(t.creatorId),
    }));

    const qaReport = await runFourStageQaPipeline({
      creator,
      org,
      methodology: db.methodology,
      task,
      rawBody: initialBody,
      userInputText,
      imageFiles,
      allTasks: annotatedTasks,
      integrationConfig: db.integrationConfig,
      llmRewriteFn: db.llmConfig?.enabled ? (prompt) => maybeRewriteWithLlm(db, prompt) : null,
      db,
    });

    let serverPosterUrl = task.posterUrl || '';
    try {
      const poster = await renderServerPoster({
        taskId: task.id,
        photoFilePath: imageFiles[0]?.filePath || null,
        headline: dynamicCoverHeadline,
        subline: task.draft?.coverSubline || task.methodologyTag || '真实实测',
        authorHandle: creator.xhsHandle,
        humanScore: qaReport.humanScore,
        theme: task.draft?.coverTheme || 'rose',
      });
      serverPosterUrl = poster.url;
    } catch (err) {
      console.warn('[mp submit-material] poster render skipped:', err?.message);
    }

    const updatedTask = {
      ...task,
      status: qaReport.passed ? 'draft_ready' : 'pending_input',
      userInputText,
      userImageUrls,
      userImageUrl: userImageUrls[0] || task.userImageUrl,
      posterUrl: serverPosterUrl || task.posterUrl,
      qaReport: {
        passed: qaReport.passed,
        overallStatus: qaReport.overallStatus,
        humanScore: qaReport.humanScore,
        similarityPct: qaReport.similarityPct,
        replacedCount: qaReport.replacedCount,
        stages: qaReport.stages,
      },
      draft: {
        ...task.draft,
        title: dynamicTitle,
        alternativeTitles: dynamicAltTitles,
        coverHeadline: dynamicCoverHeadline,
        body: qaReport.finalBody,
        humanScore: qaReport.humanScore,
      },
    };

    const nowLabel = getBeijingNow().label;
    if (userInputText) {
      const memSnippet = `小程序投喂实感：${sliceChars(userInputText, 0, 40)}`;
      if (!creator.memories.some((m) => m.content === memSnippet)) {
        creator.understandingScore = Math.min(99, (creator.understandingScore || 40) + 2);
        creator.memories.unshift({
          id: makeId('mem-mp'),
          category: '真实经历',
          content: memSnippet,
          source: '小程序3分钟打卡',
          learnedAt: nowLabel,
        });
      }
    }

    addWorkLog(
      creator,
      'generate',
      `小程序完成《${updatedTask.draft.title}》4 道质检`,
      `活人感 ${qaReport.humanScore} 分 · 查重 ${qaReport.similarityPct}%`
    );

    db.tasks[taskIdx] = updatedTask;
    saveDb();

    sendJson(res, 200, {
      task: updatedTask,
      qaReport: updatedTask.qaReport,
      creator: sanitizeCreatorForMp(creator),
    });
    return true;
  }

  const mpConfirmMatch = /^\/api\/mp\/tasks\/([^/]+)\/confirm-publish$/.exec(pathname);
  if (req.method === 'POST' && mpConfirmMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const taskIdx = db.tasks.findIndex(
      (t) => t.id === mpConfirmMatch[1] && t.creatorId === auth.creator.id
    );
    if (taskIdx === -1) {
      sendJson(res, 404, { error: '未找到该任务' });
      return true;
    }

    const body = await readBody(req);
    const task = db.tasks[taskIdx];
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;

    const receipt = parseAndValidateXhsReceipt(body.shareText, task.id, db.tasks);
    if (!receipt.ok) {
      sendJson(res, 400, { error: receipt.error });
      return true;
    }

    const nowLabel = getBeijingNow().label;
    const wasPublished = task.status === 'published';
    const updatedTask = {
      ...task,
      status: 'published',
      publishedNoteUrl: receipt.extractedUrl,
      publishedAt: receipt.publishedAt,
      publishedDate: getTodayDateStr(),
      draft: {
        ...task.draft,
        ...(body.finalTitle ? { title: String(body.finalTitle).trim() } : {}),
        ...(body.finalBody ? { body: String(body.finalBody).trim() } : {}),
      },
    };

    if (!wasPublished) {
      creator.taskExecution = creator.taskExecution || {
        weeklyAssigned: 5,
        weeklyCompleted: 0,
        lastActive: nowLabel,
      };
      creator.taskExecution.weeklyCompleted += 1;
      creator.taskExecution.lastActive = `${nowLabel}（小程序已打卡）`;
    }

    addWorkLog(
      creator,
      'publish',
      `小程序回传小红书链接完成打卡《${updatedTask.draft.title}》`,
      `回执：${receipt.extractedUrl}`
    );

    db.tasks[taskIdx] = updatedTask;

    let wecomResult = null;
    if (org?.wecomConfig?.enabled && org.wecomConfig.notifyOnPublish) {
      const md = buildPublishCelebrateMarkdown(org, creator, updatedTask, receipt.extractedUrl);
      wecomResult = await sendWecomMarkdown(org.wecomConfig.webhookUrl, md);
      org.wecomConfig.lastPushAt = nowLabel;
      org.wecomConfig.lastPushPreview = wecomResult.markdown;
    }

    saveDb();
    sendJson(res, 200, {
      task: updatedTask,
      extractedUrl: receipt.extractedUrl,
      publishedAt: receipt.publishedAt,
      wecomNotified: Boolean(wecomResult && !wecomResult.dryRun && wecomResult.ok),
      wecomPreview: wecomResult?.markdown || '',
      creator: sanitizeCreatorForMp(creator),
    });
    return true;
  }

  const mpCommentReplyMatch = /^\/api\/mp\/comments\/([^/]+)\/reply$/.exec(pathname);
  if (req.method === 'POST' && mpCommentReplyMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const body = await readBody(req);
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    if (org) {
      const targetCi = (org.commentInsights || []).find((c) => c.id === mpCommentReplyMatch[1]);
      if (targetCi) targetCi.replied = true;
    }
    addWorkLog(
      creator,
      'comment',
      `小程序一键复制问诊回复「${sliceChars(String(body.replyText || ''), 0, 20)}」`,
      '评论区高意向跟进'
    );
    saveDb();
    sendJson(res, 200, { ok: true });
    return true;
  }

  // ============ Dual-Track Micro-Tasks & Daily XHS Posts ============
  if (req.method === 'GET' && pathname === '/api/mp/micro-tasks/today') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 200, { bound: false });
      return true;
    }

    const creator = auth.creator;
    const allowPending = parsedUrl.searchParams.get('allowPending') === '1';
    const readyStandalonePostsCount = (db.xhsPosts || []).filter(
      (p) =>
        p.creatorId === creator.id &&
        (p.publishStatus === 'ready' || p.publishStatus === 'claimed')
    ).length;
    const pluginQrUrl = resolveMpWecomQrUrl(db);
    const pluginQrPosterUrl = pluginQrUrl ? await ensureWecomGuidedQrPoster(pluginQrUrl) : '';
    const isPendingOrgApproval =
      creator.entryType === 'org' && creator.orgAdmissionStatus === 'pending_approval';
    const isOrgRemovedDecision = Boolean(
      creator.orgRemovedNotice || creator.onboardingStatus === 'org_removed_decision'
    );
    if (
      isPendingOrgApproval ||
      isOrgRemovedDecision ||
      (creator.onboardingStatus && creator.onboardingStatus !== 'active')
    ) {
      if (allowPending || isPendingOrgApproval || isOrgRemovedDecision) {
        const org = creator.orgId
          ? db.organizations.find((o) => o.id === creator.orgId) || null
          : null;
        sendJson(res, 200, {
          bound: true,
          planningPending: true,
          pendingOrgApproval: isPendingOrgApproval,
          orgRemovedDecision: isOrgRemovedDecision,
          onboardingStatus: creator.onboardingStatus,
          readyStandalonePostsCount,
          boundAccounts: formatBoundAccountsSummary(db, auth.openid),
          creator: sanitizeCreatorForMp(creator, db),
          org: sanitizeOrgForMp(org),
          bundle: {
            currentTask: null,
            doneTasks: [],
            doneCounts: { reviewing: 0, approved: 0, rejected: 0, total: 0 },
            materialPoolCount: 0,
            mandatorySubmittedToday: false,
            dailyBaselineMet: false,
          },
          wecomSync: buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl }),
          inboxSummary: buildCreatorInboxSummary(creator),
        });
        return true;
      }
      sendJson(res, 200, {
        bound: false,
        onboardingIncomplete: true,
        onboardingStatus: creator.onboardingStatus,
        creator: sanitizeCreatorForMp(creator, db),
      });
      return true;
    }
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const hadPin = Boolean(creator.bindPin && /^\d{6}$/.test(String(creator.bindPin)));
    ensureCreatorBindPin(creator, db.creators);
    const preferredTaskId = parsedUrl.searchParams.get('taskId') || '';
    const { bundle, mutated } = await getCreatorMicroTaskBundleWithMeta(
      creator,
      org,
      db,
      preferredTaskId
    );
    if (!hadPin || mutated) {
      saveDb();
    }

    sendJson(res, 200, {
      bound: true,
      planningPending: false,
      readyStandalonePostsCount,
      boundAccounts: formatBoundAccountsSummary(db, auth.openid),
      creator: sanitizeCreatorForMp(creator, db),
      org: sanitizeOrgForMp(org),
      bundle,
      wecomSync: buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl }),
      inboxSummary: buildCreatorInboxSummary(creator),
    });
    return true;
  }

  if (req.method === 'PATCH' && pathname === '/api/mp/profile') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const body = await readBody(req);
    const name = String(body.name || '').trim();
    const rawHandle = String(body.xhsHandle || '').trim();
    const xhsAccountId = String(body.xhsAccountId || '').trim();
    const contactInfo = String(body.contactInfo || '').trim();

    if (!name) {
      sendJson(res, 400, { error: '请填写你的用户名或称呼' });
      return true;
    }
    if (!rawHandle) {
      sendJson(res, 400, { error: '请填写你的小红书昵称' });
      return true;
    }
    if (!xhsAccountId) {
      sendJson(res, 400, { error: '请填写你的小红书号，以便后台确认每日发布' });
      return true;
    }
    if (!contactInfo) {
      sendJson(res, 400, { error: '请填写手机号或微信号，用于结算收益' });
      return true;
    }

    const creator = auth.creator;
    creator.name = name;
    creator.avatarText = sliceChars(name, 0, 1);
    creator.xhsHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
    creator.xhsAccountId = xhsAccountId;
    creator.contactInfo = contactInfo;
    creator.profileCompleted = true;
    saveDb();

    sendJson(res, 200, {
      creator: sanitizeCreatorForMp(creator),
    });
    return true;
  }

  if (req.method === 'PATCH' && pathname === '/api/mp/profile/preferences') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const creator = auth.creator;
    const body = await readBody(req);
    let boundariesOrJobChanged = false;

    if (typeof body.name === 'string' && body.name.trim()) {
      creator.name = body.name.trim();
      creator.avatarText = sliceChars(creator.name, 0, 1);
    }
    if (typeof body.xhsAccountId === 'string') {
      const rawVal = body.xhsAccountId.trim();
      const cleaned = cleanXhsAccountInput(rawVal);
      if (rawVal && !isValidXhsAccountInput(rawVal) && !isValidXhsAccountInput(cleaned)) {
        sendJson(res, 400, { error: '请输入有效的小红书主页链接或小红书号（英文/数字/下划线/小数点）' });
        return true;
      }
      creator.xhsAccountId = cleaned;
      if (cleaned) creator.hasXhsAccount = true;
    }
    if (typeof body.contactPhone === 'string' || typeof body.contactInfo === 'string') {
      const rawPhone = String(body.contactPhone ?? body.contactInfo ?? '').trim();
      const normalized = normalizeCnMobile(rawPhone);
      if (rawPhone) {
        creator.contactInfo = normalized || rawPhone;
        if (normalized) {
          creator.wecomMobile = normalized;
          const mpU = db.mpUsers?.[auth.openid];
          if (mpU && !String(mpU.wecomMobile || '').trim()) {
            mpU.wecomMobile = normalized;
          }
        }
      }
    }

    const prevProfile = creator.onboardingProfile || {
      occupationCategory: '其他行业',
      occupationDetail: creator.niche || '创作者',
      strengths: [],
      boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      submittedAt: getBeijingNow().label,
    };
    const nextProfile = {
      ...prevProfile,
      boundaries: { ...(prevProfile.boundaries || {}) },
    };

    if (typeof body.occupationCategory === 'string' && body.occupationCategory.trim()) {
      nextProfile.occupationCategory = body.occupationCategory.trim();
      boundariesOrJobChanged = true;
    }
    if (typeof body.occupationDetail === 'string' && body.occupationDetail.trim()) {
      nextProfile.occupationDetail = body.occupationDetail.trim();
      boundariesOrJobChanged = true;
    }
    if (body.boundaries && typeof body.boundaries === 'object') {
      if (typeof body.boundaries.canShowFace === 'boolean') {
        nextProfile.boundaries.canShowFace = body.boundaries.canShowFace;
        boundariesOrJobChanged = true;
      }
      if (typeof body.boundaries.canRecordVoice === 'boolean') {
        nextProfile.boundaries.canRecordVoice = body.boundaries.canRecordVoice;
        boundariesOrJobChanged = true;
      }
      if (typeof body.boundaries.canShootWorkplace === 'boolean') {
        nextProfile.boundaries.canShootWorkplace = body.boundaries.canShootWorkplace;
        boundariesOrJobChanged = true;
      }
    }
    creator.onboardingProfile = nextProfile;

    let refreshedPendingCount = 0;
    if (boundariesOrJobChanged && (!creator.onboardingStatus || creator.onboardingStatus === 'active')) {
      const todayStr = getTodayDateStr();
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const beforeLen = (db.microTasks || []).length;
      db.microTasks = (db.microTasks || []).filter(
        (t) =>
          !(
            t.creatorId === creator.id &&
            t.dateStr === todayStr &&
            t.status === 'pending' &&
            t.createdBy !== 'expert'
          )
      );
      refreshedPendingCount = beforeLen - db.microTasks.length;
      await ensureCreatorDailyData(creator, org, db, todayStr);
    }

    saveDb();
    sendJson(res, 200, {
      ok: true,
      refreshedPendingCount,
      creator: sanitizeCreatorForMp(creator),
    });
    return true;
  }

  const mpMicroSubmitMatch = /^\/api\/mp\/micro-tasks\/([^/]+)\/submit$/.exec(pathname);
  if (req.method === 'POST' && mpMicroSubmitMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const creator = auth.creator;
    if (creator.entryType === 'org' && creator.orgAdmissionStatus === 'pending_approval') {
      sendJson(res, 403, { error: '你的机构入驻申请正等待机构负责人确认，通过后即可提交任务' });
      return true;
    }
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const body = await readBody(req);
    const isSync = parsedUrl.searchParams.get('sync') === '1' || Boolean(body.sync);

    await store.withKeyLock(`creator:${creator.id}`, async () => {
      const task = (db.microTasks || []).find(
        (t) => t.id === mpMicroSubmitMatch[1] && t.creatorId === creator.id
      );
      if (!task) {
        sendJson(res, 404, { error: '未找到该任务' });
        return;
      }

      if (
        task.status === 'pending' &&
        !isMcnOrg(org) &&
        task.taskKind !== 'persona_discovery' &&
        !task.isAd
      ) {
        const earlierPending = (db.microTasks || []).find(
          (t) =>
            t.creatorId === creator.id &&
            t.dateStr === task.dateStr &&
            t.taskKind !== 'persona_discovery' &&
            t.status === 'pending' &&
            Number(t.seqNo || 0) < Number(task.seqNo || 0)
        );
        if (earlierPending) {
          sendJson(res, 400, {
            error: `请先完成第 ${earlierPending.seqNo} 题，再按顺序提交后续任务`,
          });
          return;
        }
      }

      const result = await submitMicroTaskInstantAndAdvance({
        task,
        creator,
        org,
        db,
        saveDb,
        imageUrls: body.imageUrls,
        inputText: body.inputText,
        audioUrl: body.audioUrl,
        audioDurationSec: body.audioDurationSec,
        asrTranscript: body.asrTranscript,
        creatorNote: body.creatorNote,
        llmConfig: db.llmConfig,
        asyncDelayMs: isSync ? 0 : 3500,
      });

      if (!result.accepted) {
        sendJson(res, 400, { error: result.error || '请按任务要求填写完整后再提交' });
        return;
      }

      sendJson(res, 200, {
        accepted: true,
        ...(result.personaResult ? { personaResult: result.personaResult } : {}),
        task: result.submittedTask,
        nextTask: result.nextTask,
        bundle: result.bundle,
        creator: sanitizeCreatorForMp(result.creator, db),
      });
    });
    return true;
  }

  // ============ Skip Optional Persona Discovery Task (v3.1.0) ============
  const mpPersonaSkipMatch = /^\/api\/mp\/micro-tasks\/([^/]+)\/skip-persona$/.exec(pathname);
  if (req.method === 'POST' && mpPersonaSkipMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    await store.withKeyLock(`creator:${creator.id}`, async () => {
      const task = (db.microTasks || []).find(
        (t) => t.id === mpPersonaSkipMatch[1] && t.creatorId === creator.id
      );
      if (!task || task.taskKind !== 'persona_discovery') {
        sendJson(res, 404, { error: '未找到该人设了解题' });
        return true;
      }
      const { skippedTask, nextTask } = skipPersonaDiscoveryTask({ task, creator, db });
      const { bundle } = await getCreatorMicroTaskBundleWithMeta(creator, org, db);
      saveDb();
      sendJson(res, 200, {
        ok: true,
        skippedTask: sanitizeMicroTaskForCreator(skippedTask, db),
        nextPersonaTask: sanitizeMicroTaskForCreator(nextTask, db),
        bundle,
      });
    });
    return true;
  }

  // ============ Pre-Review Task Withdraw & Edit (v2.4.0) ============
  const mpMicroWithdrawMatch = /^\/api\/mp\/micro-tasks\/([^/]+)\/withdraw$/.exec(pathname);
  if (req.method === 'POST' && mpMicroWithdrawMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;

    await store.withKeyLock(`creator:${creator.id}`, async () => {
      const task = (db.microTasks || []).find(
        (t) => t.id === mpMicroWithdrawMatch[1] && t.creatorId === creator.id
      );
      if (!task) {
        sendJson(res, 404, { error: '未找到该任务' });
        return;
      }
      const { restoredSubmission } = withdrawReviewingMicroTask({ task });
      const { bundle } = await getCreatorMicroTaskBundleWithMeta(creator, org, db, task.id);
      saveDb();
      sendJson(res, 200, {
        ok: true,
        task: sanitizeMicroTaskForCreator(task, db),
        restoredSubmission,
        bundle,
      });
    });
    return true;
  }

  // ============ 1x/Day Swap Rejected or Unshootable Task (v2.4.0) ============
  const mpMicroSwapMatch = /^\/api\/mp\/micro-tasks\/([^/]+)\/swap$/.exec(pathname);
  if (req.method === 'POST' && mpMicroSwapMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const body = await readBody(req);

    await store.withKeyLock(`creator:${creator.id}`, async () => {
      const task = (db.microTasks || []).find(
        (t) => t.id === mpMicroSwapMatch[1] && t.creatorId === creator.id
      );
      if (!task) {
        sendJson(res, 404, { error: '未找到该任务' });
        return;
      }
      const { skippedTask, nextTask } = await swapMicroTaskOncePerDay({
        task,
        creator,
        org,
        db,
        reason: body?.reason || '',
      });
      const { bundle } = await getCreatorMicroTaskBundleWithMeta(creator, org, db, nextTask?.id || '');
      saveDb();
      sendJson(res, 200, {
        ok: true,
        skippedTask: sanitizeMicroTaskForCreator(skippedTask, db),
        nextTask: sanitizeMicroTaskForCreator(nextTask, db),
        bundle,
      });
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/micro-tasks/next') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    sendJson(res, 400, {
      error: '今日任务已按最优顺序排布，请完成当前任务后自动解锁下一题',
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/mp/xhs-posts/today') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 200, { bound: false });
      return true;
    }

    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const dateStr = getTodayDateStr();
    const isOnboardingIncomplete = Boolean(
      creator.onboardingStatus && creator.onboardingStatus !== 'active'
    );
    if (!isOnboardingIncomplete) {
      const poolSynced = syncMaterialPoolState(db);
      const { mutated } = await ensureCreatorDailyData(creator, org, db);
      if (poolSynced || mutated) {
        saveDb();
      }
    }
    const creatorPosts = (db.xhsPosts || []).filter(
      (p) => p.creatorId === creator.id && p.publishStatus !== 'planned'
    );
    // Carry over any unconsumed ready/claimed post across days until published; ad posts pin first!
    const unconsumedVisiblePosts = creatorPosts
      .filter(
        (p) =>
          (p.publishStatus === 'ready' || p.publishStatus === 'claimed') &&
          Boolean(p.confirmedAt || p.claimedAt || creator.autoReleaseXhsPost)
      )
      .sort((a, b) => {
        const adA = a.isAd ? 1 : 0;
        const adB = b.isAd ? 1 : 0;
        if (adA !== adB) return adB - adA;
        if (adA === 1) {
          const dlA = String(a.adBriefSnapshot?.publishDeadline || '9999-12-31');
          const dlB = String(b.adBriefSnapshot?.publishDeadline || '9999-12-31');
          if (dlA !== dlB) return dlA.localeCompare(dlB);
        }
        return String(b.confirmedAt || b.updatedAt || '').localeCompare(
          String(a.confirmedAt || a.updatedAt || '')
        );
      });
    const todayPublishedPosts = creatorPosts.filter(
      (p) => p.dateStr === dateStr && p.publishStatus === 'monitored_published'
    );
    const visiblePosts =
      unconsumedVisiblePosts.length > 0 ? unconsumedVisiblePosts : todayPublishedPosts;
    const pendingConfirmPosts = creatorPosts.filter(
      (p) =>
        p.publishStatus === 'pending_confirm' ||
        p.publishStatus === 'client_reviewing' ||
        p.publishStatus === 'client_approved' ||
        (!p.confirmedAt && !p.claimedAt && !p.monitoredPublishedAt && !creator.autoReleaseXhsPost)
    );
    const hasPendingConfirm = pendingConfirmPosts.length > 0;
    const poolStats = getCreatorMaterialPoolStats(creator.id, db);

    // Option A (P1-3): Even before onboarding completes, show explicitly confirmed standalone ready notes
    if (isOnboardingIncomplete) {
      sendJson(res, 200, {
        bound: true,
        onboardingIncomplete: true,
        onboardingStatus: creator.onboardingStatus,
        dateStr,
        wecomBound: isOpenIdOrCreatorWechatBound(db, creator),
        materialPoolCount: poolStats.materialPoolCount,
        creator: sanitizeCreatorForMp(creator, db),
        org: sanitizeOrgForMp(org),
        posts: visiblePosts.map((p) => sanitizeXhsPostForMp(p)).filter(Boolean),
        hasPendingConfirm,
        pendingConfirmCount: pendingConfirmPosts.length,
        microSummary: {
          tokenBalance: Number(creator.tokenBalance || 0),
          materialPoolCount: poolStats.materialPoolCount,
          approvedTodayCount: 0,
          reviewingTodayCount: 0,
          totalApprovedAllTime: 0,
          earnedTokensToday: 0,
        },
      });
      return true;
    }

    sendJson(res, 200, {
      bound: true,
      dateStr,
      wecomBound: isOpenIdOrCreatorWechatBound(db, creator),
      materialPoolCount: poolStats.materialPoolCount,
      creator: sanitizeCreatorForMp(creator, db),
      posts: visiblePosts.map((p) => sanitizeXhsPostForMp(p)).filter(Boolean),
      hasPendingConfirm,
      pendingConfirmCount: pendingConfirmPosts.length,
    });
    return true;
  }

  const mpXhsTitleMatch = /^\/api\/mp\/xhs-posts\/([^/]+)\/select-title$/.exec(pathname);
  if (req.method === 'POST' && mpXhsTitleMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const post = (db.xhsPosts || []).find(
      (p) => p.id === mpXhsTitleMatch[1] && p.creatorId === auth.creator.id
    );
    if (!post) {
      sendJson(res, 404, { error: '未找到今日小红书内容' });
      return true;
    }
    const body = await readBody(req);
    const nextTitle = String(body.title || '').trim();
    if (nextTitle) {
      post.title = nextTitle;
      post.coverHeadline = `${sliceChars(nextTitle, 0, 9)} / ${sliceChars(nextTitle, 9, 18) || '真实体验记录'}`;
      const rawPhoto = (post.imageUrls || []).find((u) => u && u !== post.coverUrl);
      try {
        const poster = await renderServerPoster({
          taskId: post.id,
          photoFilePath: rawPhoto ? resolveLocalUploadPath(rawPhoto) : null,
          headline: post.coverHeadline,
          subline: (post.tags?.[0] || '真实实测').replace(/^#/, ''),
          authorHandle: auth.creator.xhsHandle,
          theme: 'rose',
        });
        const oldCover = post.coverUrl;
        post.coverUrl = poster.url;
        post.imageUrls = [
          poster.url,
          ...(post.imageUrls || []).filter((u) => u && u !== oldCover && u !== poster.url),
        ];
      } catch (err) {
        console.warn('[mp xhs select-title] poster render skipped:', err?.message);
      }
      post.updatedAt = getBeijingNow().label;
      saveDb();
    }
    sendJson(res, 200, { post: sanitizeXhsPostForMp(post) });
    return true;
  }

  const mpXhsClaimMatch = /^\/api\/mp\/xhs-posts\/([^/]+)\/claim-publish$/.exec(pathname);
  if (req.method === 'POST' && mpXhsClaimMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }

    const post = (db.xhsPosts || []).find(
      (p) => p.id === mpXhsClaimMatch[1] && p.creatorId === auth.creator.id
    );
    if (!post) {
      sendJson(res, 404, { error: '未找到今日小红书内容' });
      return true;
    }

    const now = getBeijingNow().label;
    if (post.publishStatus === 'ready') {
      post.publishStatus = 'claimed';
    }
    post.claimedAt = now;
    post.updatedAt = now;

    auth.creator.taskExecution = auth.creator.taskExecution || {
      weeklyAssigned: 5,
      weeklyCompleted: 0,
      lastActive: now,
    };
    auth.creator.taskExecution.lastActive = `${now}（已领取今日小红书内容）`;
    addWorkLog(
      auth.creator,
      'publish',
      `一键保存图文并领取发布《${post.title}》`,
      '后台自动监控发布状态'
    );
    saveDb();
    sendJson(res, 200, { post: sanitizeXhsPostForMp(post), creator: sanitizeCreatorForMp(auth.creator, db) });
    return true;
  }

  // ============ Creator 1-Tap Confirm Published & Dequeue Next From Material Pool (v2.4.0) ============
  const mpXhsConfirmPubMatch = /^\/api\/mp\/xhs-posts\/([^/]+)\/confirm-published$/.exec(pathname);
  if (req.method === 'POST' && mpXhsConfirmPubMatch) {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定账号' });
      return true;
    }
    const creator = auth.creator;
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const body = await readBody(req);

    await store.withKeyLock(`creator:${creator.id}`, async () => {
      const post = (db.xhsPosts || []).find(
        (p) => p.id === mpXhsConfirmPubMatch[1] && p.creatorId === creator.id
      );
      if (!post) {
        sendJson(res, 404, { error: '未找到该小红书笔记' });
        return;
      }

      const now = getBeijingNow().label;
      const nowIso = new Date().toISOString();
      const rawShare = String(body?.shareText || body?.publishedNoteUrl || '').trim();
      const linkMatch = rawShare.match(
        /https?:\/\/(?:www\.)?(?:xiaohongshu\.com|xhslink\.com)\/[^\s"'<>，,。)）】\]]+/i
      );
      if (linkMatch) {
        post.publishedNoteUrl = linkMatch[0];
      }

      let bonusGranted = 0;
      if (post.publishedNoteUrl && !post.publishLinkBonusGranted) {
        bonusGranted = 10;
        post.publishLinkBonusGranted = true;
        creator.tokenBalance = Number(creator.tokenBalance || 0) + bonusGranted;
        creator.tokenLedger = Array.isArray(creator.tokenLedger) ? creator.tokenLedger : [];
        creator.tokenLedger.unshift({
          id: makeId('tl'),
          time: now,
          delta: bonusGranted,
          reason: '回传小红书发布链接奖励',
          pool: 'personal',
        });
        creator.tokenLedger = creator.tokenLedger.slice(0, 50);
      }

      post.publishStatus = 'monitored_published';
      post.monitoredPublishedAt = now;
      post.publishedAt = nowIso;
      post.verifiedBy = post.publishedNoteUrl ? 'creator_link_confirm' : 'creator_tap_confirm';
      post.updatedAt = now;

      addWorkLog(
        creator,
        'publish',
        `确认已发布小红书《${post.title}》`,
        bonusGranted > 0 ? `+${bonusGranted} 积分` : '已核销并解锁下一篇'
      );

      const nextRes = await maybeGenerateNextPostFromMaterialPool({
        creator,
        org,
        db,
      });

      saveDb();
      const pendingConfirmCount = (db.xhsPosts || []).filter(
        (p) =>
          p.creatorId === creator.id &&
          (p.publishStatus === 'pending_confirm' ||
            p.publishStatus === 'client_reviewing' ||
            p.publishStatus === 'client_approved')
      ).length;
      sendJson(res, 200, {
        ok: true,
        post: sanitizeXhsPostForMp(post),
        bonusGranted,
        nextPostQueued: Boolean(nextRes.generated && nextRes.post),
        nextPost: nextRes.generated ? sanitizeXhsPostForMp(nextRes.post) : null,
        materialPoolCount: nextRes.materialPoolCount,
        pendingConfirmCount,
        creator: sanitizeCreatorForMp(creator, db),
      });
    });
    return true;
  }

  // ============ Blogger Topic Pitches（「我想拍 / 提报想法」, v3.9.0) ============
  const formatCreatorPitches = (creatorId) => {
    const list = Array.isArray(db.creatorTopicPitches) ? db.creatorTopicPitches : [];
    const topicsById = new Map(
      (Array.isArray(db.contentTopics) ? db.contentTopics : [])
        .filter(Boolean)
        .map((t) => [t.id, t])
    );
    return list
      .filter((p) => p && p.creatorId === creatorId)
      .slice(0, 30)
      .map((p) => ({
        ...p,
        convertedTopicTitle:
          p.convertedTopicTitle ||
          (p.convertedTopicId ? topicsById.get(p.convertedTopicId)?.title || '' : ''),
      }));
  };

  if (req.method === 'GET' && pathname === '/api/mp/pitches') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 200, { ok: true, pitches: [] });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      pitches: formatCreatorPitches(auth.creator.id),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/mp/pitches') {
    const auth = getAuthedMpCreator(req, db);
    if (auth.errorStatus) {
      sendJson(res, auth.errorStatus, { error: auth.error });
      return true;
    }
    if (!auth.creator) {
      sendJson(res, 403, { error: '请先绑定小红书账号后再提报选题想法' });
      return true;
    }
    if (auth.creator.orgAdmissionStatus === 'pending_approval') {
      sendJson(res, 403, { error: '账号待机构确认准入后再提报选题想法' });
      return true;
    }
    const body = await readBody(req);
    const text = String(body.text || '').trim().slice(0, 600);
    const rawAudioUrl = String(body.audioUrl || '').trim();
    const audioUrl = rawAudioUrl && rawAudioUrl.startsWith('/uploads/') ? rawAudioUrl : '';
    const audioDurationSec = Math.max(0, Math.min(300, Math.round(Number(body.audioDurationSec || 0))));
    let audioTranscript = String(body.audioTranscript || '').trim().slice(0, 600);
    const images = Array.isArray(body.images)
      ? body.images
          .map((u) => String(u || '').trim())
          .filter((u) => u && (u.startsWith('/uploads/') || /^https?:\/\//i.test(u)))
          .slice(0, 3)
      : [];

    if (!text && !audioUrl && !audioTranscript) {
      sendJson(res, 400, { error: '请输入想拍的主题想法，或录制一段语音说明' });
      return true;
    }

    if (audioUrl && !audioTranscript) {
      try {
        const localPath = resolveLocalUploadPath(audioUrl);
        if (localPath) {
          const asr = await transcribeAudioFile(localPath, 'audio/mpeg', db.integrationConfig);
          if (asr?.transcript) audioTranscript = String(asr.transcript).trim().slice(0, 600);
        }
      } catch {
        // Keep audioUrl even if ASR fails
      }
    }

    const nowLabel = getBeijingNow().label;
    db.creatorTopicPitches = Array.isArray(db.creatorTopicPitches) ? db.creatorTopicPitches : [];
    const pitch = {
      id: makeId('pit'),
      orgId: auth.creator.orgId || 'org-individual',
      creatorId: auth.creator.id,
      text,
      audioUrl,
      audioDurationSec,
      audioTranscript,
      images,
      status: 'pending',
      convertedTopicId: '',
      convertedTopicTitle: '',
      opsReply: '',
      handledBy: '',
      handledAt: '',
      createdAt: nowLabel,
      updatedAt: nowLabel,
    };
    db.creatorTopicPitches.unshift(pitch);
    const perCreatorCounts = new Map();
    db.creatorTopicPitches = db.creatorTopicPitches.filter((p) => {
      if (!p) return false;
      const key = p.creatorId || '_';
      const next = (perCreatorCounts.get(key) || 0) + 1;
      perCreatorCounts.set(key, next);
      return next <= 50;
    });
    saveDb();
    sendJson(res, 200, {
      ok: true,
      pitch,
      pitches: formatCreatorPitches(auth.creator.id),
    });
    return true;
  }

  return false;
}
