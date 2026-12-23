import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  History,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import {
  AccountPlanRevisionItem,
  AccountPositioningPlan,
  AdminUser,
  CreatorProfile,
  OperatorKnowledgeBase,
  Organization,
  OrgInviteAssets,
  ViralNoteTemplate,
} from '../../types';
import { api } from '../../api';

interface Props {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  currentAdmin?: AdminUser | null;
  knowledgeBase?: OperatorKnowledgeBase;
  embeddedMode?: 'creator_drawer' | 'matrix' | 'kb';
  embeddedCreatorId?: string;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onKnowledgeBaseChange?: (kb: OperatorKnowledgeBase) => void;
  onGoDispatchTask?: (creatorId?: string, orgId?: string) => void;
  onNotify: (msg: string) => void;
}

type FilterStatus = 'pending_approval' | 'action_needed' | 'plan_sent' | 'active' | 'all';
type PlanSectionKey =
  | 'positioning'
  | 'whatWeBuild'
  | 'pillars'
  | 'whyThisDirection'
  | 'identityOrGrowth'
  | 'starterKit'
  | 'dailyGuide';

const SECTION_FIELD_KEYS: Record<PlanSectionKey, string[]> = {
  positioning: ['positioningTitle', 'matrixRole', 'visualFormat'],
  whatWeBuild: ['whatWeBuild'],
  pillars: ['contentPillars'],
  whyThisDirection: ['whyThisDirection'],
  identityOrGrowth: [
    'orgBrandCard.honorTitle',
    'orgBrandCard.roleBadge',
    'orgBrandCard.incentiveRule',
    'growthAndIncomeHope.day30Target',
    'growthAndIncomeHope.day90Target',
    'growthAndIncomeHope.monthlyIncomeRange',
    'growthAndIncomeHope.incomeBreakdown',
  ],
  starterKit: [
    'starterKit.suggestedNicknames',
    'starterKit.avatarDirection',
    'starterKit.bioLines',
  ],
  dailyGuide: ['dailyCollaborationGuide'],
};

function formatPlanValueForDisplay(val: unknown): string {
  if (val === undefined || val === null || val === '') return '（空）';
  if (typeof val === 'string') return val.trim() || '（空）';
  if (Array.isArray(val)) {
    if (val.length === 0) return '（空）';
    return val
      .map((item) => {
        if (item && typeof item === 'object') {
          const p = item as { ratio?: string; title?: string; example?: string };
          return `${p.ratio || ''}${p.ratio ? '｜' : ''}${p.title || ''}${
            p.example ? `（例：${p.example}）` : ''
          }`.trim();
        }
        return String(item ?? '').trim();
      })
      .filter(Boolean)
      .join('\n');
  }
  return String(val);
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending_plan: { label: '待出规划', cls: 'bg-[#FFF1F2] text-[#E11D48] border-[#FECACA]' },
  revision_requested: {
    label: '博主申请微调',
    cls: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  },
  plan_sent: { label: '已下发待确认', cls: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]' },
  active: { label: '已确认开跑', cls: 'bg-[#ECFDF5] text-[#065F46] border-[#BBF7D0]' },
};

export const OnboardingPlanPanel: React.FC<Props> = ({
  organizations,
  humanCreators,
  currentAdmin = null,
  knowledgeBase,
  embeddedMode,
  embeddedCreatorId,
  onCreatorsChange,
  onOrganizationsChange,
  onKnowledgeBaseChange,
  onGoDispatchTask,
  onNotify,
}) => {
  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  const [viewMode, setViewMode] = useState<'creator' | 'matrix' | 'kb'>(() =>
    embeddedMode === 'matrix' ? 'matrix' : embeddedMode === 'kb' ? 'kb' : 'creator'
  );
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('action_needed');
  const [selectedId, setSelectedId] = useState<string>(embeddedCreatorId || '');
  const [updatingOrgId, setUpdatingOrgId] = useState<string | null>(null);

  useEffect(() => {
    if (embeddedMode === 'matrix') setViewMode('matrix');
    else if (embeddedMode === 'kb') setViewMode('kb');
    else if (embeddedMode === 'creator_drawer') setViewMode('creator');
  }, [embeddedMode]);

  useEffect(() => {
    if (embeddedMode === 'creator_drawer' && embeddedCreatorId) {
      setSelectedId(embeddedCreatorId);
    }
  }, [embeddedMode, embeddedCreatorId]);

  const handleToggleOrgType = async (org: Organization) => {
    const nextType: 'mcn' | 'enterprise_kos' = org.orgType === 'mcn' ? 'enterprise_kos' : 'mcn';
    setUpdatingOrgId(org.id);
    try {
      const res = await api.adminUpdateOrganization(org.id, { orgType: nextType });
      onOrganizationsChange(res.organizations);
      onNotify(
        nextType === 'mcn'
          ? `已将「${org.orgName}」切换为 MCN 三段式内容提效模式`
          : `已将「${org.orgName}」切换为企业门店 KOS 模式`
      );
    } catch (err: any) {
      onNotify(err?.message || '切换机构模式失败');
    } finally {
      setUpdatingOrgId(null);
    }
  };
  const [inviteAssetsMap, setInviteAssetsMap] = useState<Record<string, OrgInviteAssets>>({});
  const [inviteLoadingOrgId, setInviteLoadingOrgId] = useState<string>('');
  const [inviteEnvVersion, setInviteEnvVersion] = useState<'release' | 'trial'>('release');

  // Diagnosis controls
  const [xhsInput, setXhsInput] = useState('');
  const [showManualDiag, setShowManualDiag] = useState(false);
  const [manualBio, setManualBio] = useState('');
  const [manualNotesText, setManualNotesText] = useState('');
  const [diagnosing, setDiagnosing] = useState(false);

  // Plan viewer / per-section editor state
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [dispatchingPlan, setDispatchingPlan] = useState(false);
  const [editingSection, setEditingSection] = useState<PlanSectionKey | null>(null);
  const [expandedDiffSections, setExpandedDiffSections] = useState<Record<string, boolean>>({});
  const [showAllRevisions, setShowAllRevisions] = useState(false);

  const [positioningTitle, setPositioningTitle] = useState('');
  const [matrixRole, setMatrixRole] = useState('');
  const [whatWeBuild, setWhatWeBuild] = useState('');
  const [visualFormat, setVisualFormat] = useState('');
  const [whyThisDirection, setWhyThisDirection] = useState('');
  const [day30Target, setDay30Target] = useState('');
  const [day90Target, setDay90Target] = useState('');
  const [monthlyIncomeRange, setMonthlyIncomeRange] = useState('');
  const [incomeBreakdown, setIncomeBreakdown] = useState('');
  const [orgHonorTitle, setOrgHonorTitle] = useState('');
  const [orgRoleBadge, setOrgRoleBadge] = useState('');
  const [orgIncentiveRule, setOrgIncentiveRule] = useState('');
  const [pillars, setPillars] = useState<Array<{ ratio: string; title: string; example: string }>>(
    []
  );
  const [nicknamesText, setNicknamesText] = useState('');
  const [avatarDirection, setAvatarDirection] = useState('');
  const [bioLinesText, setBioLinesText] = useState('');
  const [dailyGuideText, setDailyGuideText] = useState('');

  // Knowledge Base editor state
  const [kbSopText, setKbSopText] = useState(knowledgeBase?.operatorSopText || '');
  const [kbTemplates, setKbTemplates] = useState<ViralNoteTemplate[]>(
    knowledgeBase?.viralTemplates || []
  );
  const [savingKb, setSavingKb] = useState(false);

  useEffect(() => {
    if (knowledgeBase) {
      setKbSopText(knowledgeBase.operatorSopText || '');
      setKbTemplates(Array.isArray(knowledgeBase.viralTemplates) ? knowledgeBase.viralTemplates : []);
    }
  }, [knowledgeBase?.updatedAt]);

  // Org matrix controls
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgIndustry, setNewOrgIndustry] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [editingTokenOrgId, setEditingTokenOrgId] = useState<string>('');
  const [editingTokenValue, setEditingTokenValue] = useState<string>('');
  const [editingProfileOrgId, setEditingProfileOrgId] = useState<string>('');
  const [orgSellingPointsInput, setOrgSellingPointsInput] = useState<string>('');
  const [orgKeywordsInput, setOrgKeywordsInput] = useState<string>('');
  const [orgForbiddenInput, setOrgForbiddenInput] = useState<string>('');
  const [savingOrgProfile, setSavingOrgProfile] = useState(false);
  const [matrixBusyOrgId, setMatrixBusyOrgId] = useState<string>('');

  const counts = useMemo(() => {
    let pendingApproval = 0;
    let actionNeeded = 0;
    let planSent = 0;
    let active = 0;
    for (const c of humanCreators) {
      const st = c.onboardingStatus || 'active';
      const isPendingApproval =
        c.orgAdmissionStatus === 'pending_approval' || st === 'pending_org_approval';
      if (isPendingApproval) pendingApproval += 1;
      else if (st === 'pending_plan' || st === 'revision_requested') actionNeeded += 1;
      else if (st === 'plan_sent') planSent += 1;
      else active += 1;
    }
    return { pendingApproval, actionNeeded, planSent, active, all: humanCreators.length };
  }, [humanCreators]);

  useEffect(() => {
    if (filterStatus === 'action_needed' && counts.actionNeeded === 0 && counts.all > 0) {
      setFilterStatus(
        counts.pendingApproval > 0 ? 'pending_approval' : counts.planSent > 0 ? 'plan_sent' : 'all'
      );
    }
  }, [counts.actionNeeded, counts.pendingApproval, counts.planSent, counts.all, filterStatus]);

  const filteredCreators = useMemo(() => {
    return humanCreators.filter((c) => {
      const st = c.onboardingStatus || 'active';
      const isPendingApproval =
        c.orgAdmissionStatus === 'pending_approval' || st === 'pending_org_approval';
      if (filterStatus === 'pending_approval') return isPendingApproval;
      if (filterStatus === 'action_needed') {
        return !isPendingApproval && (st === 'pending_plan' || st === 'revision_requested');
      }
      if (filterStatus === 'plan_sent') return !isPendingApproval && st === 'plan_sent';
      if (filterStatus === 'active') return !isPendingApproval && st === 'active';
      return true;
    });
  }, [humanCreators, filterStatus]);

  const selectedCreator = useMemo(() => {
    if (embeddedMode === 'creator_drawer' && embeddedCreatorId) {
      return humanCreators.find((c) => c.id === embeddedCreatorId) || null;
    }
    const exact = filteredCreators.find((c) => c.id === selectedId);
    if (exact) return exact;
    return filteredCreators[0] || humanCreators[0] || null;
  }, [embeddedMode, embeddedCreatorId, filteredCreators, humanCreators, selectedId]);

  const syncPlanDraftFromCreator = (creator: CreatorProfile | null) => {
    if (!creator) return;
    const plan = creator.accountPlan;
    setPositioningTitle(plan?.positioningTitle || '');
    setMatrixRole(plan?.matrixRole || '');
    setWhatWeBuild(plan?.whatWeBuild || '');
    setVisualFormat(plan?.visualFormat || '');
    setWhyThisDirection(plan?.whyThisDirection || '');
    setDay30Target(plan?.growthAndIncomeHope?.day30Target || '');
    setDay90Target(plan?.growthAndIncomeHope?.day90Target || '');
    setMonthlyIncomeRange(plan?.growthAndIncomeHope?.monthlyIncomeRange || '');
    setIncomeBreakdown(plan?.growthAndIncomeHope?.incomeBreakdown || '');
    setOrgHonorTitle(
      plan?.orgBrandCard?.honorTitle ||
        (creator.orgName ? `${creator.orgName} · 领航种草官` : '品牌 · 领航种草官')
    );
    setOrgRoleBadge(plan?.orgBrandCard?.roleBadge || plan?.matrixRole || '品牌领航种草官');
    setOrgIncentiveRule(
      plan?.orgBrandCard?.incentiveRule ||
        '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。'
    );
    setPillars(
      Array.isArray(plan?.contentPillars) && plan.contentPillars.length > 0
        ? plan.contentPillars.map((p) => ({ ...p }))
        : [
            { ratio: '50%', title: '行业大实话避坑', example: '' },
            { ratio: '30%', title: '3步极简清单', example: '' },
            { ratio: '20%', title: '日常实拍问答', example: '' },
          ]
    );
    setNicknamesText((plan?.starterKit?.suggestedNicknames || []).join('\n'));
    setAvatarDirection(plan?.starterKit?.avatarDirection || '');
    setBioLinesText((plan?.starterKit?.bioLines || []).join('\n'));
    setDailyGuideText((plan?.dailyCollaborationGuide || []).join('\n'));
  };

  useEffect(() => {
    setEditingSection(null);
    setExpandedDiffSections({});
    setShowAllRevisions(false);
  }, [selectedCreator?.id]);

  useEffect(() => {
    if (!selectedCreator) return;
    if (selectedCreator.id !== selectedId) {
      setSelectedId(selectedCreator.id);
    }
    setXhsInput(selectedCreator.xhsAccountId || selectedCreator.xhsDiagnosis?.rawInput || '');
    setManualBio(selectedCreator.xhsDiagnosis?.profileSnapshot?.bio || '');
    setManualNotesText('');
    setShowManualDiag(false);
    syncPlanDraftFromCreator(selectedCreator);
  }, [selectedCreator?.id, selectedCreator?.accountPlan?.updatedAt, selectedCreator?.accountPlan?.generatedAt]);

  const partnerOrgs = useMemo(
    () => organizations.filter((o) => o.id !== 'org-individual'),
    [organizations]
  );

  const loadOrgInviteAssets = async (
    orgId: string,
    forceRefresh = false,
    envOverride?: 'release' | 'trial'
  ) => {
    const envVersion = envOverride || inviteEnvVersion;
    setInviteLoadingOrgId(orgId);
    try {
      const assets = await api.adminGetOrgInviteAssets(orgId, { envVersion, forceRefresh });
      setInviteAssetsMap((prev) => ({ ...prev, [orgId]: assets }));
      if (forceRefresh) {
        onNotify(`已刷新${envVersion === 'trial' ? '体验版（自测）' : '正式版（对外发群）'}邀请链接与小程序码`);
      }
    } catch (err: any) {
      if (forceRefresh) {
        onNotify(err?.message || '获取微信群邀请物料失败');
      }
    } finally {
      setInviteLoadingOrgId((curr) => (curr === orgId ? '' : curr));
    }
  };

  useEffect(() => {
    if (viewMode !== 'matrix') return;
    partnerOrgs.forEach((org) => {
      if (!inviteAssetsMap[org.id] && inviteLoadingOrgId !== org.id) {
        void loadOrgInviteAssets(org.id, false);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, partnerOrgs.map((o) => o.id).join(',')]);

  const handleDiagnoseXhs = async (useManual = false) => {
    if (!selectedCreator) return;
    setDiagnosing(true);
    try {
      const res = await api.adminDiagnoseCreatorXhs(
        selectedCreator.id,
        useManual
          ? { xhsAccountInput: xhsInput.trim(), manualBio: manualBio.trim(), manualNotesText: manualNotesText.trim() }
          : { xhsAccountInput: xhsInput.trim() }
      );
      onCreatorsChange(res.creators);
      const st = res.diagnosis?.status;
      if ((res as any).fallbackMode) {
        onNotify(
          `【规则兜底提示】${(res as any).fallbackReason || '外部抓取/大模型未配置，当前为占位结果'}`
        );
      } else if (st === 'completed') {
        onNotify(`已完成「${selectedCreator.name}」小红书老号抓取与诊断，并更新规划初稿`);
      } else {
        onNotify(res.diagnosis?.pastStyleSummary || '抓取未返回公开资料，可展开手动粘贴诊断');
      }
    } catch (err: any) {
      onNotify(err?.message || '抓取小红书老号失败');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleRegeneratePlan = async () => {
    if (!selectedCreator) return;
    if (
      (selectedCreator.accountPlan?.planRevisions?.length || 0) > 0 &&
      !window.confirm(
        '重新生成将覆盖当前规划书内容（历史人工修订记录仍会保留在后台日志中），确认继续吗？'
      )
    ) {
      return;
    }
    setGeneratingPlan(true);
    try {
      const res = await api.adminGenerateCreatorPlan(selectedCreator.id);
      onCreatorsChange(res.creators);
      setEditingSection(null);
      setExpandedDiffSections({});
      if ((res as any).fallbackMode) {
        onNotify(
          `【规则兜底提示】${(res as any).fallbackReason || '当前由规则模板兜底生成初稿，请人工核对'}`
        );
      } else {
        onNotify(`已为「${selectedCreator.name}」重新生成《账号定位与起号规划书》AI 默认方案`);
      }
    } catch (err: any) {
      onNotify(err?.message || '生成规划书失败');
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleStartEditSection = (section: PlanSectionKey) => {
    syncPlanDraftFromCreator(selectedCreator);
    setEditingSection(section);
  };

  const handleCancelEditSection = () => {
    syncPlanDraftFromCreator(selectedCreator);
    setEditingSection(null);
  };

  const handleSaveSection = async (section: PlanSectionKey, notifyCreatorPopup = false) => {
    if (!selectedCreator) return;
    const isOrgMember = Boolean(
      selectedCreator.entryType === 'org' ||
        (selectedCreator.orgId && selectedCreator.orgId !== 'org-individual')
    );
    let sectionPayload: Partial<AccountPositioningPlan> = {};
    if (section === 'positioning') {
      if (!positioningTitle.trim()) {
        onNotify('请填写「账号一句话定位」');
        return;
      }
      sectionPayload = {
        positioningTitle: positioningTitle.trim(),
        matrixRole: matrixRole.trim(),
        visualFormat: visualFormat.trim(),
      };
    } else if (section === 'whatWeBuild') {
      if (!whatWeBuild.trim()) {
        onNotify('请填写「我们会把你的账号做成什么样」');
        return;
      }
      sectionPayload = { whatWeBuild: whatWeBuild.trim() };
    } else if (section === 'pillars') {
      sectionPayload = { contentPillars: pillars.filter((p) => p.title.trim()) };
    } else if (section === 'whyThisDirection') {
      sectionPayload = { whyThisDirection: whyThisDirection.trim() };
    } else if (section === 'identityOrGrowth') {
      sectionPayload = isOrgMember
        ? {
            orgBrandCard: {
              honorTitle: orgHonorTitle.trim(),
              roleBadge: orgRoleBadge.trim() || matrixRole.trim() || '品牌领航种草官',
              dutyVision: selectedCreator.accountPlan?.orgBrandCard?.dutyVision || '',
              incentiveRule: orgIncentiveRule.trim(),
            },
          }
        : {
            growthAndIncomeHope: {
              day30Target: day30Target.trim(),
              day90Target: day90Target.trim(),
              monthlyIncomeRange: monthlyIncomeRange.trim(),
              incomeBreakdown: incomeBreakdown.trim(),
            },
          };
    } else if (section === 'starterKit') {
      const cleanNicknames = nicknamesText
        .split(/\r?\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 3);
      const cleanBioLines = bioLinesText
        .split(/\r?\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4);
      sectionPayload = {
        starterKit: {
          suggestedNicknames: cleanNicknames,
          avatarDirection: avatarDirection.trim(),
          bioLines: cleanBioLines,
        },
      };
    } else if (section === 'dailyGuide') {
      const cleanGuide = dailyGuideText
        .split(/\r?\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5);
      sectionPayload = { dailyCollaborationGuide: cleanGuide };
    }

    setSavingPlan(true);
    try {
      const res = await api.adminSaveCreatorAccountPlan(selectedCreator.id, {
        ...sectionPayload,
        notifyCreatorPopup,
      });
      onCreatorsChange(res.creators);
      setEditingSection(null);
      const addedCount = Number(res.addedRevisionsCount || 0);
      if (notifyCreatorPopup) {
        onNotify(
          `已保存并向「${selectedCreator.name}」小程序推送弹窗提醒（右上角铃铛同步亮红点）`
        );
      } else if (addedCount > 0) {
        onNotify(`已静默保存修改（未打扰博主），并记录 ${addedCount} 项修订对比`);
      } else {
        onNotify('内容未发生变化，无需新增修订记录');
      }
    } catch (err: any) {
      onNotify(err?.message || '保存修改失败');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleDispatchPlan = async () => {
    if (!selectedCreator || !selectedCreator.accountPlan) return;
    if (editingSection) {
      onNotify('请先保存或取消当前正在编辑的板块');
      return;
    }
    setDispatchingPlan(true);
    try {
      const isOrgEmployee = selectedCreator.entryType === 'org';
      const res = await api.adminSaveCreatorAccountPlan(selectedCreator.id, {
        dispatchToCreator: true,
        activateDirectly: isOrgEmployee,
      });
      onCreatorsChange(res.creators);
      if (isOrgEmployee && res.activatedDirectly) {
        onNotify(
          res.wecomNotify?.sent
            ? `已为机构员工「${selectedCreator.name}」激活今日任务，并发送企微卡片提醒`
            : `已为机构员工「${selectedCreator.name}」直接激活今日任务（进小程序即可开干）`
        );
      } else {
        onNotify(
          res.wecomNotify?.sent
            ? `已下发《账号规划书》给 ${selectedCreator.name}，并同步企微卡片通知`
            : `已下发《账号规划书》至 ${selectedCreator.name} 的小程序端（${res.wecomNotify?.note || '等待博主确认'}）`
        );
      }
    } catch (err: any) {
      onNotify(err?.message || '下发规划书失败');
    } finally {
      setDispatchingPlan(false);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    setCreatingOrg(true);
    try {
      const res = await api.adminCreateOrg({
        orgName: newOrgName.trim(),
        industry: newOrgIndustry.trim() || '新消费服务',
        tierKey: 'standard',
        billingModel: 'subscription_plus_revshare',
        defaultOwnership: 'employee_personal',
      });
      onOrganizationsChange(res.organizations);
      setNewOrgName('');
      setNewOrgIndustry('');
      onNotify(`已新建合作机构「${res.org.orgName}」，机构码：${res.org.inviteToken}`);
    } catch (err: any) {
      onNotify(err?.message || '新建机构失败');
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleSaveOrgToken = async (orgId: string, regenerate = false) => {
    try {
      const res = await api.adminUpdateOrgInviteToken(orgId, {
        inviteToken: regenerate ? undefined : editingTokenValue.trim(),
        regenerate,
      });
      onOrganizationsChange(res.organizations);
      setEditingTokenOrgId('');
      setEditingTokenValue('');
      onNotify(`机构码已更新为：${res.org.inviteToken}`);
    } catch (err: any) {
      onNotify(err?.message || '更新机构码失败');
    }
  };

  const handleSaveOrgProfile = async (orgId: string) => {
    setSavingOrgProfile(true);
    try {
      const res = await api.adminUpdateOrgProfile(orgId, {
        coreSellingPoints: orgSellingPointsInput,
        seoKeywords: orgKeywordsInput,
        forbiddenWords: orgForbiddenInput,
      });
      onOrganizationsChange(res.organizations);
      onCreatorsChange(res.creators);
      setEditingProfileOrgId('');
      onNotify(`已更新「${res.org.orgName}」的核心卖点、SEO 关键词与违禁词库`);
    } catch (err: any) {
      onNotify(err?.message || '更新机构词库失败');
    } finally {
      setSavingOrgProfile(false);
    }
  };

  const handleGenerateOrgMatrix = async (org: Organization) => {
    setMatrixBusyOrgId(org.id);
    try {
      const res = await api.adminGenerateOrgMatrixPlans(org.id, { includeActive: false });
      onCreatorsChange(res.creators);
      const count = res.plannedCount ?? res.updatedCount;
      const skipPart =
        res.skippedPendingApprovalCount && res.skippedPendingApprovalCount > 0
          ? `（已自动跳过 ${res.skippedPendingApprovalCount} 位待准入审批人员）`
          : '';
      onNotify(
        count > 0
          ? `已为「${org.orgName}」${count} 位已准入待规划员工统一排布差异化矩阵人设${skipPart}`
          : `「${org.orgName}」当前没有已准入待出规划的员工${skipPart}`
      );
    } catch (err: any) {
      onNotify(err?.message || '矩阵规划排布失败');
    } finally {
      setMatrixBusyOrgId('');
    }
  };

  const copyText = (txt: string, label: string) => {
    navigator.clipboard?.writeText(txt).catch(() => {});
    onNotify(`已复制${label}：${txt}`);
  };

  const handleSaveKb = async () => {
    setSavingKb(true);
    try {
      const res = await api.adminSaveKnowledgeBase({
        operatorSopText: kbSopText,
        viralTemplates: kbTemplates,
      });
      onKnowledgeBaseChange?.(res.knowledgeBase);
      onNotify('起号心法知识库已保存，后续 AI 实时规划将立即引用最新心法与题型模板');
    } catch (err: any) {
      onNotify(err?.message || '保存知识库失败');
    } finally {
      setSavingKb(false);
    }
  };

  const handleAddKbTemplate = () => {
    setKbTemplates((prev) => [
      ...prev,
      {
        id: `vt-${Date.now().toString(36)}`,
        name: '新爆款题型模板',
        applicableIndustries: '全行业通用',
        hookFormula: '',
        structureGuide: '',
        enabled: true,
      },
    ]);
  };

  const diag = selectedCreator?.xhsDiagnosis;
  const prof = selectedCreator?.onboardingProfile;
  const activePlan = selectedCreator?.accountPlan || null;
  const planRevisions: AccountPlanRevisionItem[] = Array.isArray(activePlan?.planRevisions)
    ? activePlan.planRevisions
    : [];
  const isSelectedOrgMember = Boolean(
    selectedCreator &&
      (selectedCreator.entryType === 'org' ||
        (selectedCreator.orgId && selectedCreator.orgId !== 'org-individual'))
  );
  const isBloggerGoalsMode = Boolean(
    prof && (prof.mode === 'mcn_blogger_goals' || prof.bloggerGoals)
  );
  const hasExistingXhsAccount = Boolean(
    selectedCreator &&
      selectedCreator.hasXhsAccount !== false &&
      (selectedCreator.hasXhsAccount ||
        selectedCreator.xhsAccountId ||
        selectedCreator.xhsHandle ||
        Number(selectedCreator.xhsFollowers || 0) > 0)
  );

  const getLatestSectionRevisions = (section: PlanSectionKey): AccountPlanRevisionItem[] => {
    const keys = new Set(SECTION_FIELD_KEYS[section]);
    const latestMap = new Map<string, AccountPlanRevisionItem>();
    for (const rev of planRevisions) {
      if (rev && keys.has(rev.fieldKey)) {
        latestMap.set(rev.fieldKey, rev);
      }
    }
    return Array.from(latestMap.values());
  };

  const renderSectionHeader = (section: PlanSectionKey, title: string, subtitle?: string) => {
    const revs = getLatestSectionRevisions(section);
    const isEditingThis = editingSection === section;
    const isDiffOpen = Boolean(expandedDiffSections[section]);
    return (
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-[13px] font-semibold text-[#0F172A]">{title}</h4>
            {revs.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[10.5px] font-medium">
                已人工修订
              </span>
            )}
          </div>
          {subtitle && <p className="text-[11px] text-[#64748B] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {revs.length > 0 && !isEditingThis && (
            <button
              type="button"
              onClick={() =>
                setExpandedDiffSections((prev) => ({ ...prev, [section]: !prev[section] }))
              }
              className="px-2 py-1 rounded-[5px] border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7] text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
            >
              <History className="w-3 h-3" />
              {isDiffOpen ? '收起对比' : '对比原稿'}
            </button>
          )}
          {!isEditingThis && (
            <button
              type="button"
              disabled={savingPlan || (editingSection !== null && editingSection !== section)}
              onClick={() => handleStartEditSection(section)}
              className="px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A] text-[11px] font-medium cursor-pointer inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Pencil className="w-3 h-3" />
              修改
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderSectionDiff = (section: PlanSectionKey) => {
    const revs = getLatestSectionRevisions(section);
    if (!expandedDiffSections[section] || revs.length === 0) return null;
    return (
      <div className="mt-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 space-y-2">
        <div className="text-[11px] font-semibold text-[#92400E]">
          原稿与当前改后对比（已存档供后续 AI 学习）
        </div>
        {revs.map((rev) => (
          <div
            key={rev.id}
            className="rounded-md bg-white/85 border border-[#FEF3C7] p-2.5 space-y-1.5 text-[12px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#0F172A]">{rev.fieldLabel}</span>
              <span className="text-[10.5px] text-[#64748B] font-num">
                {rev.editedBy} · {rev.editedAt}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="rounded bg-[#F8FAFC] border border-[#E2E8F0] p-2">
                <div className="text-[10.5px] font-medium text-[#64748B] mb-0.5">AI 原稿</div>
                <div className="text-[#64748B] line-through whitespace-pre-line break-words leading-relaxed">
                  {formatPlanValueForDisplay(rev.aiOriginalValue)}
                </div>
              </div>
              <div className="rounded bg-[#ECFDF5] border border-[#BBF7D0] p-2">
                <div className="text-[10.5px] font-medium text-[#065F46] mb-0.5">当前改后</div>
                <div className="text-[#0F172A] whitespace-pre-line break-words leading-relaxed">
                  {formatPlanValueForDisplay(rev.revisedValue)}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderSectionEditActions = (section: PlanSectionKey) => (
    <div className="flex items-center justify-end gap-2 pt-2">
      <button
        type="button"
        disabled={savingPlan}
        onClick={handleCancelEditSection}
        className="px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9] text-[12px] font-medium cursor-pointer inline-flex items-center gap-1"
      >
        <X className="w-3.5 h-3.5" />
        取消
      </button>
      <button
        type="button"
        disabled={savingPlan}
        onClick={() => handleSaveSection(section, false)}
        className="px-3.5 py-1.5 rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] text-white text-[12px] font-medium cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
      >
        <Check className="w-3.5 h-3.5" />
        {savingPlan ? '保存中...' : '静默保存'}
      </button>
      <button
        type="button"
        disabled={savingPlan}
        onClick={() => handleSaveSection(section, true)}
        className="px-3.5 py-1.5 rounded-[6px] bg-[#E11D48] hover:bg-[#BE123C] text-white text-[12px] font-semibold cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
      >
        <Send className="w-3.5 h-3.5" />
        {savingPlan ? '发送中...' : '保存并弹窗通知博主'}
      </button>
    </div>
  );

  return (
    <div className={embeddedMode ? 'w-full' : 'flex-1 flex flex-col min-h-screen'}>
      {/* Top 56px mode & filter bar (Direction C) */}
      {!embeddedMode && (
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 bg-white border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode('creator')}
            className={`px-3 py-1.5 rounded-[5px] text-[12.5px] font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
              viewMode === 'creator'
                ? 'bg-[#0F172A] text-white'
                : 'bg-[#F3F5F8] text-[#475569] hover:bg-[#E9EDF2] hover:text-[#0F172A]'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            单博主规划审阅
          </button>
          <button
            type="button"
            onClick={() => setViewMode('matrix')}
            className={`px-3 py-1.5 rounded-[5px] text-[12.5px] font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
              viewMode === 'matrix'
                ? 'bg-[#0F172A] text-white'
                : 'bg-[#F3F5F8] text-[#475569] hover:bg-[#E9EDF2] hover:text-[#0F172A]'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            机构矩阵总览与机构码管理 ({partnerOrgs.length})
          </button>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setViewMode('kb')}
              className={`px-3 py-1.5 rounded-[5px] text-[12.5px] font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                viewMode === 'kb'
                  ? 'bg-[#0F172A] text-white'
                  : 'bg-[#F3F5F8] text-[#475569] hover:bg-[#E9EDF2] hover:text-[#0F172A]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              起号心法知识库 ({kbTemplates.filter((t) => t.enabled).length} 题型)
            </button>
          )}
        </div>

        {viewMode === 'creator' && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            {(
              [
                ['pending_approval', `待机构审批 (${counts.pendingApproval})`],
                ['action_needed', `待出规划/微调 (${counts.actionNeeded})`],
                ['plan_sent', `已下发待确认 (${counts.planSent})`],
                ['active', `已确认开跑 (${counts.active})`],
                ['all', `全部 (${counts.all})`],
              ] as Array<[FilterStatus, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterStatus(key)}
                className={`px-2.5 py-1 rounded-[4px] cursor-pointer border transition-colors font-num ${
                  filterStatus === key
                    ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3] font-semibold'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F3F5F8]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>
      )}

      <main className={embeddedMode ? 'space-y-3' : 'flex-1 p-3 space-y-3'}>

      {/* Mode 1: Single Creator Review & Reverse Plan Studio */}
      {viewMode === 'creator' && (
        <div className="space-y-4">
          {/* Creator Selector Strip */}
          {embeddedMode !== 'creator_drawer' && (
          <div className="flex flex-wrap gap-2">
            {filteredCreators.length === 0 ? (
              <div className="w-full bg-white rounded-xl border border-[var(--line)] p-6 text-center text-[13px] text-[#475569]">
                当前筛选下暂无博主，可切换到「全部」查看已有创作者档案。
              </div>
            ) : (
              filteredCreators.map((c) => {
                const st = c.onboardingStatus || 'active';
                const isPendingApproval = c.orgAdmissionStatus === 'pending_approval';
                const badge = isPendingApproval
                  ? {
                      label: '待准入审批',
                      cls: 'bg-[#FFF7ED] text-[#C2410C] border-[#FDBA74]',
                    }
                  : st === 'active' && c.accountPlan?.activatedByAdmin
                    ? {
                        label: '已激活开跑',
                        cls: 'bg-[#ECFDF5] text-[#065F46] border-[#BBF7D0]',
                      }
                    : STATUS_BADGE[st] || STATUS_BADGE.active;
                const active = selectedCreator?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`px-3 py-2 rounded-xl border text-left cursor-pointer transition-all flex items-center gap-2 ${
                      active
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-[#0F172A] border-[var(--line)] hover:border-[#64748B]'
                    }`}
                  >
                    <span className="font-medium text-[13px]">{c.name}</span>
                    <span
                      className={`text-[11px] px-1.5 py-0.5 rounded border ${
                        active ? 'bg-white/15 text-white border-white/25' : badge.cls
                      }`}
                    >
                      {badge.label}
                    </span>
                    <span className={`text-[11px] ${active ? 'text-white/75' : 'text-[#475569]'}`}>
                      {c.entryType === 'individual' ||
                      c.accountType === 'individual' ||
                      !c.orgId ||
                      c.orgId === 'org-individual'
                        ? '独立个人博主'
                        : c.orgName || '机构'}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          )}

          {selectedCreator && (
            <div
              className={
                embeddedMode === 'creator_drawer'
                  ? 'space-y-4'
                  : 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-start'
              }
            >
              {/* Left Column: Icebreaker Profile + JustOneAPI Diagnosis */}
              <div
                className={
                  embeddedMode === 'creator_drawer' ? 'space-y-4' : 'lg:col-span-5 space-y-4'
                }
              >
                {selectedCreator.onboardingStatus === 'revision_requested' &&
                  selectedCreator.accountPlan?.revisionRequestNote && (
                    <div className="bg-[#FFFBEB] border border-[#F59E0B] rounded-xl p-4">
                      <div className="text-[12px] font-semibold text-[#92400E]">
                        博主申请微调规划（{selectedCreator.accountPlan.revisionRequestedAt}）
                      </div>
                      <p className="text-[13px] text-[#78350F] mt-1 leading-relaxed">
                        「{selectedCreator.accountPlan.revisionRequestNote}」
                      </p>
                    </div>
                  )}

                {/* Step 0 Icebreaker Profile (All Q&A Read-Only Summary) */}
                <div className="bg-white rounded-xl border border-[var(--line)] p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-[#0F172A]">
                          {selectedCreator.name} · 破冰环节回答总览
                        </h3>
                        {prof && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10.5px] font-semibold border ${
                              isBloggerGoalsMode
                                ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                                : 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]'
                            }`}
                          >
                            {isBloggerGoalsMode ? 'MCN 签约目标破冰' : '标准 3 题破冰'}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-[#475569]">
                        企微通知：
                        {selectedCreator.wecomUserId ? (
                          <span className="text-[#065F46] font-medium">
                            已连通 ({selectedCreator.wecomUserId})
                          </span>
                        ) : (
                          <span className="text-[#92400E]">
                            待扫码关注{selectedCreator.wecomMobile ? `（手机 ${selectedCreator.wecomMobile}）` : ''}
                          </span>
                        )}
                      </p>
                    </div>
                    {onGoDispatchTask && (
                      <button
                        type="button"
                        onClick={() => onGoDispatchTask(selectedCreator.id, selectedCreator.orgId)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Send className="w-3 h-3" />
                        去为该博主派发任务 →
                      </button>
                    )}
                  </div>

                  {/* Basic Intake Metadata Strip */}
                  <div className="grid grid-cols-2 gap-2 text-[12px]">
                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2">
                      <div className="text-[10.5px] text-[#64748B]">入驻方式 / 归属</div>
                      <div className="font-medium text-[#0F172A] mt-0.5 truncate">
                        {!isSelectedOrgMember
                          ? '独立个人博主'
                          : `合作机构 · ${selectedCreator.orgName || '未分配'}`}
                      </div>
                    </div>
                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2">
                      <div className="text-[10.5px] text-[#64748B]">小红书账号</div>
                      <div className="font-medium text-[#0F172A] mt-0.5 truncate">
                        {hasExistingXhsAccount
                          ? selectedCreator.xhsAccountId || selectedCreator.xhsHandle || '已有老号'
                          : '0 起号新博主（未注册）'}
                      </div>
                    </div>
                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2">
                      <div className="text-[10.5px] text-[#64748B]">联系手机号</div>
                      <div className="font-medium text-[#0F172A] mt-0.5 font-num truncate">
                        {selectedCreator.contactInfo || selectedCreator.wecomMobile || '未填写'}
                      </div>
                    </div>
                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2">
                      <div className="text-[10.5px] text-[#64748B]">破冰提交时间</div>
                      <div className="font-medium text-[#0F172A] mt-0.5 font-num truncate">
                        {prof?.submittedAt || '后台建档'}
                      </div>
                    </div>
                  </div>

                  {selectedCreator.entryType === 'org' &&
                    selectedCreator.orgId &&
                    selectedCreator.orgAdmissionStatus === 'pending_approval' && (
                      <div className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] p-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] text-[#92400E]">
                          <strong>待机构准入确认：</strong>该成员通过口令自助入驻（不在预录入名单中），批准后将开放机构任务与矩阵排布。
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await api.approveOrgMember(
                                  selectedCreator.orgId!,
                                  selectedCreator.id
                                );
                                onCreatorsChange(res.creators);
                                onNotify(`已批准「${selectedCreator.name}」正式加入机构`);
                              } catch (err: any) {
                                onNotify(err?.message || '批准失败');
                              }
                            }}
                            className="ts-btn-primary px-2.5 py-1 text-[12px] cursor-pointer"
                          >
                            批准加入机构
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`确认将「${selectedCreator.name}」移出该机构吗？`)) return;
                              try {
                                const res = await api.removeOrgMember(
                                  selectedCreator.orgId!,
                                  selectedCreator.id
                                );
                                onCreatorsChange(res.creators);
                                onNotify(`已将「${selectedCreator.name}」移出机构`);
                              } catch (err: any) {
                                onNotify(err?.message || '移出失败');
                              }
                            }}
                            className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#BE123C] cursor-pointer"
                          >
                            移出机构
                          </button>
                        </div>
                      </div>
                    )}

                  {selectedCreator.profileDriftAlert && (
                    <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-2.5 text-[12px] text-[#92400E]">
                      <strong>主页异动提醒：</strong>
                      {selectedCreator.profileDriftAlert.message}
                    </div>
                  )}

                  {selectedCreator.personaOptimizeRequest?.status === 'pending' && (
                    <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-2.5 text-[12px] text-[#1E40AF]">
                      <strong>本月人设精修申请（{selectedCreator.personaOptimizeRequest.month}）：</strong>
                      {selectedCreator.personaOptimizeRequest.note || '希望重新优化昵称与简介'}
                    </div>
                  )}

                  {prof && isBloggerGoalsMode ? (
                    <div className="space-y-2 text-[13px]">
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 flex items-center justify-between gap-2">
                        <span className="text-[12px] text-[#475569]">Q1 拍摄时能不能真人出镜？</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[12px] font-semibold border ${
                            prof.boundaries?.canShowFace
                              ? 'bg-[#ECFDF5] text-[#065F46] border-[#BBF7D0]'
                              : 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                          }`}
                        >
                          {prof.boundaries?.canShowFace
                            ? '可以真人露脸出镜'
                            : '不露脸（拍手/产品/桌面）'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                          <div className="text-[11px] text-[#64748B]">Q2 希望小红书达到多少粉丝？</div>
                          <div className="text-[15px] font-bold text-[#0F172A] mt-1 font-num">
                            {prof.bloggerGoals?.targetFollowers || '未填写'}
                          </div>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                          <div className="text-[11px] text-[#64748B]">Q3 希望月广告收入达到多少？</div>
                          <div className="text-[15px] font-bold text-[#BE123C] mt-1 font-num">
                            {prof.bloggerGoals?.targetMonthlyAdIncome || '未填写'}
                          </div>
                        </div>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 flex items-center justify-between gap-2">
                        <span className="text-[12px] text-[#475569]">Q4 以后是否希望做私域直播？</span>
                        <span className="px-2.5 py-0.5 rounded-md bg-white border border-[#CBD5E1] text-[12px] font-semibold text-[#0F172A]">
                          {prof.bloggerGoals?.liveStreamPlan || '未填写'}
                        </span>
                      </div>
                    </div>
                  ) : prof ? (
                    <div className="space-y-2.5 text-[13px]">
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                        <div className="text-[11px] text-[#64748B]">Q1 职业大类与具体岗位</div>
                        <div className="font-semibold text-[#0F172A] mt-0.5">
                          {prof.occupationCategory} · {prof.occupationDetail}
                        </div>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                        <div className="text-[11px] text-[#64748B] mb-1.5">Q2 外在或特长亮点</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(prof.strengths || []).map((s) => (
                            <span
                              key={s}
                              className="px-2 py-0.5 rounded-md bg-white border border-[#E2E8F0] text-[12px] text-[#0F172A]"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                        <div className="text-[11px] text-[#64748B] mb-1.5">
                          Q3 不可逾越的拍摄底线（任务引擎硬卡控）
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <span
                            className={`px-2 py-1 rounded-md text-[12px] font-medium border ${
                              prof.boundaries?.canShowFace
                                ? 'bg-[#ECFDF5] text-[#065F46] border-[#BBF7D0]'
                                : 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                            }`}
                          >
                            {prof.boundaries?.canShowFace ? '可真人露脸' : '严禁露脸（仅手/物/背影）'}
                          </span>
                          <span
                            className={`px-2 py-1 rounded-md text-[12px] font-medium border ${
                              prof.boundaries?.canRecordVoice
                                ? 'bg-[#ECFDF5] text-[#065F46] border-[#BBF7D0]'
                                : 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                            }`}
                          >
                            {prof.boundaries?.canRecordVoice ? '可语音出声' : '不出声（仅打字）'}
                          </span>
                          <span
                            className={`px-2 py-1 rounded-md text-[12px] font-medium border ${
                              prof.boundaries?.canShootWorkplace
                                ? 'bg-[#ECFDF5] text-[#065F46] border-[#BBF7D0]'
                                : 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                            }`}
                          >
                            {prof.boundaries?.canShootWorkplace
                              ? '可拍工作现场/门店'
                              : '仅居家/桌面日常'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[12px] text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                      该博主为后台建档账号，尚未通过小程序提交破冰问卷（当前赛道：{selectedCreator.niche || selectedCreator.roleTitle}）。
                    </div>
                  )}
                </div>

                {/* JustOneAPI Old-Account Diagnosis Card */}
                <div className="bg-white rounded-xl border border-[var(--line)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-[14px] font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <Search className="w-4 h-4 text-[#E11D48]" />
                      小红书老号自动抓取与诊断（JustOneAPI）
                    </h4>
                    {diag?.fetchedAt && (
                      <span className="text-[11px] text-[#475569] font-num">{diag.fetchedAt}</span>
                    )}
                  </div>

                  <div className="flex gap-2">
                    <input
                      value={xhsInput}
                      onChange={(e) => setXhsInput(e.target.value)}
                      placeholder="小红书唯一 ID 或个人主页分享链接"
                      className="ts-input flex-1 px-3 py-1.5 text-[12px]"
                    />
                    <button
                      type="button"
                      disabled={diagnosing || !xhsInput.trim()}
                      onClick={() => handleDiagnoseXhs(false)}
                      className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${diagnosing ? 'animate-spin' : ''}`} />
                      {diagnosing ? '抓取中...' : '抓取并诊断'}
                    </button>
                  </div>

                  {diag ? (
                    <div className="space-y-2.5 text-[12px]">
                      {diag.profileSnapshot && (
                        <div className="bg-[#F3F5F8] rounded-lg p-3 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#0F172A]">
                              {diag.profileSnapshot.nickname || '未命名主页'}
                              {diag.profileSnapshot.redId ? `（ID: ${diag.profileSnapshot.redId}）` : ''}
                            </span>
                            <span className="text-[#475569] font-num">
                              粉丝 {diag.profileSnapshot.followersText || '0'} · 获赞{' '}
                              {diag.profileSnapshot.likedCount || 0}
                            </span>
                          </div>
                          {diag.profileSnapshot.bio && (
                            <p className="text-[#4B5563]">简介：{diag.profileSnapshot.bio}</p>
                          )}
                        </div>
                      )}

                      {diag.pastStyleSummary && (
                        <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#78350F] leading-relaxed">
                          <div className="font-semibold mb-1">
                            诊断结论：{diag.accountDecisionLabel || '老号升级'}
                          </div>
                          {diag.pastStyleSummary}
                        </div>
                      )}

                      {Array.isArray(diag.weaknesses) && diag.weaknesses.length > 0 && (
                        <div>
                          <div className="font-semibold text-[#0F172A] mb-1">原账号核心卡点</div>
                          <ul className="list-disc pl-4 space-y-1 text-[#4B5563]">
                            {diag.weaknesses.map((w, idx) => (
                              <li key={idx}>{w}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {Array.isArray(diag.recentNotesSample) && diag.recentNotesSample.length > 0 && (
                        <div>
                          <div className="font-semibold text-[#0F172A] mb-1">
                            近期抓取笔记样本（{diag.recentNotesSample.length} 篇）
                          </div>
                          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                            {diag.recentNotesSample.map((n) => (
                              <div
                                key={n.noteId}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#F3F5F8] text-[11px]"
                              >
                                <span className="truncate text-[#0F172A]">{n.title}</span>
                                <span className="text-[#475569] font-num shrink-0">
                                  赞{n.likes} / 藏{n.collected}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[12px] text-[#475569]">
                      {selectedCreator.hasXhsAccount
                        ? '点击上方「抓取并诊断」读取博主历史笔记并自动生成改善建议。'
                        : '该博主为 0 起号新账号，无需抓老号；右侧已为其准备好开号四件套（昵称/头像/四行简介）。'}
                    </div>
                  )}

                  <div className="pt-1 border-t border-[var(--line)]">
                    <button
                      type="button"
                      onClick={() => setShowManualDiag((v) => !v)}
                      className="text-[11px] text-[#475569] hover:text-[#0F172A] underline cursor-pointer"
                    >
                      {showManualDiag ? '收起手动粘贴兜底' : '账号私密或搜不到？展开手动粘贴简介/标题诊断'}
                    </button>
                    {showManualDiag && (
                      <div className="mt-2 space-y-2">
                        <input
                          value={manualBio}
                          onChange={(e) => setManualBio(e.target.value)}
                          placeholder="粘贴主页简介..."
                          className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                        />
                        <textarea
                          rows={3}
                          value={manualNotesText}
                          onChange={(e) => setManualNotesText(e.target.value)}
                          placeholder="每行粘贴 1 条近期笔记标题..."
                          className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                        />
                        <button
                          type="button"
                          disabled={diagnosing}
                          onClick={() => handleDiagnoseXhs(true)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          按手动粘贴内容生成诊断
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Column: Read-Only AI Default Account Plan with Per-Section Edit & Revision Tracking */}
              <div
                className={
                  embeddedMode === 'creator_drawer'
                    ? 'bg-white rounded-xl border border-[var(--line)] p-4 space-y-4'
                    : 'lg:col-span-7 bg-white rounded-xl border border-[var(--line)] p-5 space-y-4'
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[16px] font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#E11D48]" />
                        《账号定位与起号规划书》
                      </h3>
                      {activePlan &&
                        (planRevisions.length > 0 ? (
                          <span className="px-2 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[11px] font-semibold font-num">
                            已人工修订 {planRevisions.length} 次
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#CBD5E1] text-[#334155] text-[11px] font-medium">
                            AI 默认方案
                          </span>
                        ))}
                    </div>
                    <p className="text-[12px] text-[#64748B] mt-0.5">
                      默认以只读方式展示 AI 给出的方案；如需调整，点击对应板块「修改」，系统会自动保存「AI 原稿 → 人工修改」供后续学习
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingPlan || savingPlan}
                    onClick={handleRegeneratePlan}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    {generatingPlan ? 'AI 生成中...' : 'AI 重新生成初稿'}
                  </button>
                </div>

                {!activePlan ? (
                  <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center space-y-3">
                    <div className="text-[14px] font-semibold text-[#0F172A]">
                      暂未生成 AI 默认《账号定位与起号规划书》
                    </div>
                    <p className="text-[12px] text-[#64748B] max-w-md mx-auto leading-relaxed">
                      点击下方按钮，AI 将结合左侧破冰问卷与老号诊断结果（如有）生成一版可读的默认规划方案。
                    </p>
                    <button
                      type="button"
                      disabled={generatingPlan}
                      onClick={handleRegeneratePlan}
                      className="ts-btn-accent px-4 py-2 text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      {generatingPlan ? 'AI 生成中...' : '立即生成 AI 默认规划书'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Section 1: Positioning / Matrix Role / Visual Format */}
                    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                      {renderSectionHeader('positioning', '1. 账号一句话定位 & 矩阵角色 & 出镜形式')}
                      {editingSection === 'positioning' ? (
                        <div className="space-y-2.5 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                                账号一句话定位
                              </label>
                              <input
                                value={positioningTitle}
                                onChange={(e) => setPositioningTitle(e.target.value)}
                                placeholder="例如：不露脸原相机实拍｜一线皮肤管理师精简避坑号"
                                className="ts-input w-full px-3 py-2 text-[13px] bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                                矩阵角色分工
                              </label>
                              <input
                                value={matrixRole}
                                onChange={(e) => setMatrixRole(e.target.value)}
                                placeholder="如：一线专业拆解主理人"
                                className="ts-input w-full px-3 py-2 text-[13px] bg-white"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#475569] mb-1">
                              出镜与画面形式（严格遵守博主拍摄底线）
                            </label>
                            <input
                              value={visualFormat}
                              onChange={(e) => setVisualFormat(e.target.value)}
                              className="ts-input w-full px-3 py-2 text-[13px] bg-white"
                            />
                          </div>
                          {renderSectionEditActions('positioning')}
                        </div>
                      ) : (
                        <div className="space-y-2 text-[13px]">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="text-[15px] font-semibold text-[#0F172A] leading-snug">
                              {activePlan.positioningTitle || '（未填写）'}
                            </div>
                            {activePlan.matrixRole && (
                              <span className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[11.5px] font-medium text-[#334155] shrink-0">
                                {activePlan.matrixRole}
                              </span>
                            )}
                          </div>
                          <div className="text-[12.5px] text-[#475569] leading-relaxed">
                            <span className="font-medium text-[#334155]">出镜与画面：</span>
                            {activePlan.visualFormat || '（未填写）'}
                          </div>
                          {renderSectionDiff('positioning')}
                        </div>
                      )}
                    </section>

                    {/* Section 2: What We Build */}
                    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                      {renderSectionHeader('whatWeBuild', '2. 我们会把你的账号做成什么样')}
                      {editingSection === 'whatWeBuild' ? (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={4}
                            value={whatWeBuild}
                            onChange={(e) => setWhatWeBuild(e.target.value)}
                            className="ts-input w-full px-3 py-2 text-[13px] min-h-[96px] leading-relaxed bg-white"
                          />
                          {renderSectionEditActions('whatWeBuild')}
                        </div>
                      ) : (
                        <div>
                          <p className="text-[13.5px] text-[#1E293B] leading-relaxed whitespace-pre-line">
                            {activePlan.whatWeBuild || '（未填写）'}
                          </p>
                          {renderSectionDiff('whatWeBuild')}
                        </div>
                      )}
                    </section>

                    {/* Section 3: Content Pillars */}
                    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                      {renderSectionHeader('pillars', '3. 三大内容栏目配比')}
                      {editingSection === 'pillars' ? (
                        <div className="space-y-2 pt-1">
                          {pillars.map((p, idx) => (
                            <div key={idx} className="grid grid-cols-12 gap-2">
                              <input
                                value={p.ratio}
                                onChange={(e) => {
                                  const next = [...pillars];
                                  next[idx] = { ...next[idx], ratio: e.target.value };
                                  setPillars(next);
                                }}
                                className="ts-input col-span-2 px-2 py-1.5 text-[12px] font-num bg-white"
                                placeholder="50%"
                              />
                              <input
                                value={p.title}
                                onChange={(e) => {
                                  const next = [...pillars];
                                  next[idx] = { ...next[idx], title: e.target.value };
                                  setPillars(next);
                                }}
                                className="ts-input col-span-4 px-2.5 py-1.5 text-[12px] bg-white"
                                placeholder="栏目名称"
                              />
                              <input
                                value={p.example}
                                onChange={(e) => {
                                  const next = [...pillars];
                                  next[idx] = { ...next[idx], example: e.target.value };
                                  setPillars(next);
                                }}
                                className="ts-input col-span-6 px-2.5 py-1.5 text-[12px] bg-white"
                                placeholder="示例选题标题"
                              />
                            </div>
                          ))}
                          {renderSectionEditActions('pillars')}
                        </div>
                      ) : (
                        <div>
                          <div className="space-y-1.5">
                            {(activePlan.contentPillars || []).length === 0 ? (
                              <div className="text-[12.5px] text-[#64748B]">（未配置栏目）</div>
                            ) : (
                              (activePlan.contentPillars || []).map((p, idx) => (
                                <div
                                  key={idx}
                                  className="flex flex-wrap sm:flex-nowrap items-baseline gap-2.5 rounded-lg bg-white border border-[#E2E8F0] px-3 py-2 text-[13px]"
                                >
                                  <span className="px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] text-[11.5px] font-semibold font-num shrink-0">
                                    {p.ratio}
                                  </span>
                                  <span className="font-semibold text-[#0F172A] shrink-0">
                                    {p.title}
                                  </span>
                                  {p.example && (
                                    <span className="text-[12px] text-[#64748B] leading-snug">
                                      例：{p.example}
                                    </span>
                                  )}
                                </div>
                              ))
                            )}
                          </div>
                          {renderSectionDiff('pillars')}
                        </div>
                      )}
                    </section>

                    {/* Section 4: Why This Direction */}
                    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                      {renderSectionHeader('whyThisDirection', '4. 为什么要做成这样')}
                      {editingSection === 'whyThisDirection' ? (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={4}
                            value={whyThisDirection}
                            onChange={(e) => setWhyThisDirection(e.target.value)}
                            className="ts-input w-full px-3 py-2 text-[13px] min-h-[96px] leading-relaxed bg-white"
                          />
                          {renderSectionEditActions('whyThisDirection')}
                        </div>
                      ) : (
                        <div>
                          <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-line">
                            {activePlan.whyThisDirection || '（未填写）'}
                          </p>
                          {renderSectionDiff('whyThisDirection')}
                        </div>
                      )}
                    </section>

                    {/* Section 5: Org Honor Card OR Individual Growth & Income */}
                    {isSelectedOrgMember ? (
                      <section className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2]/60 p-4 space-y-2.5">
                        {renderSectionHeader(
                          'identityOrGrowth',
                          '5. 机构领航种草官荣誉卡',
                          '机构员工专属，不展示个人外部商单收入'
                        )}
                        {editingSection === 'identityOrGrowth' ? (
                          <div className="space-y-2 pt-1">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] text-[#475569] mb-1">
                                  荣誉主头衔
                                </label>
                                <input
                                  value={orgHonorTitle}
                                  onChange={(e) => setOrgHonorTitle(e.target.value)}
                                  placeholder="如：杭州亚优文化 · 领航种草官"
                                  className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white font-semibold"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-[#475569] mb-1">
                                  角色身份子徽章
                                </label>
                                <input
                                  value={orgRoleBadge}
                                  onChange={(e) => setOrgRoleBadge(e.target.value)}
                                  placeholder="如：一线专业拆解主理人"
                                  className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#475569] mb-1">
                                机构团队激励说明
                              </label>
                              <input
                                value={orgIncentiveRule}
                                onChange={(e) => setOrgIncentiveRule(e.target.value)}
                                className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                              />
                            </div>
                            {renderSectionEditActions('identityOrGrowth')}
                          </div>
                        ) : (
                          <div className="space-y-2 text-[13px]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[#0F172A]">
                                {activePlan.orgBrandCard?.honorTitle ||
                                  (selectedCreator.orgName
                                    ? `${selectedCreator.orgName} · 领航种草官`
                                    : '品牌 · 领航种草官')}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-white border border-[#FECDD3] text-[#BE123C] text-[11.5px] font-medium">
                                {activePlan.orgBrandCard?.roleBadge ||
                                  activePlan.matrixRole ||
                                  '品牌领航种草官'}
                              </span>
                            </div>
                            <p className="text-[12.5px] text-[#475569] leading-relaxed">
                              {activePlan.orgBrandCard?.incentiveRule ||
                                '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。'}
                            </p>
                            {renderSectionDiff('identityOrGrowth')}
                          </div>
                        )}
                      </section>
                    ) : (
                      <section className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB]/60 p-4 space-y-2.5">
                        {renderSectionHeader(
                          'identityOrGrowth',
                          '5. 粉丝量与变现月收入预期',
                          '独立个人博主专属'
                        )}
                        {editingSection === 'identityOrGrowth' ? (
                          <div className="space-y-2 pt-1">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                value={day30Target}
                                onChange={(e) => setDay30Target(e.target.value)}
                                placeholder="30天粉丝目标"
                                className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
                              />
                              <input
                                value={day90Target}
                                onChange={(e) => setDay90Target(e.target.value)}
                                placeholder="90天粉丝目标"
                                className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
                              />
                              <input
                                value={monthlyIncomeRange}
                                onChange={(e) => setMonthlyIncomeRange(e.target.value)}
                                placeholder="预估月收入"
                                className="ts-input px-2.5 py-1.5 text-[12px] bg-white font-semibold"
                              />
                            </div>
                            <input
                              value={incomeBreakdown}
                              onChange={(e) => setIncomeBreakdown(e.target.value)}
                              placeholder="收入构成说明"
                              className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                            />
                            {renderSectionEditActions('identityOrGrowth')}
                          </div>
                        ) : (
                          <div className="space-y-2 text-[12.5px]">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <div className="bg-white rounded-lg border border-[#FDE68A] px-3 py-2">
                                <div className="text-[10.5px] text-[#92400E]">30 天粉丝目标</div>
                                <div className="font-semibold text-[#0F172A] mt-0.5 font-num">
                                  {activePlan.growthAndIncomeHope?.day30Target || '（未填写）'}
                                </div>
                              </div>
                              <div className="bg-white rounded-lg border border-[#FDE68A] px-3 py-2">
                                <div className="text-[10.5px] text-[#92400E]">90 天粉丝目标</div>
                                <div className="font-semibold text-[#0F172A] mt-0.5 font-num">
                                  {activePlan.growthAndIncomeHope?.day90Target || '（未填写）'}
                                </div>
                              </div>
                              <div className="bg-white rounded-lg border border-[#FDE68A] px-3 py-2">
                                <div className="text-[10.5px] text-[#92400E]">预估月收入</div>
                                <div className="font-semibold text-[#BE123C] mt-0.5 font-num">
                                  {activePlan.growthAndIncomeHope?.monthlyIncomeRange || '（未填写）'}
                                </div>
                              </div>
                            </div>
                            {activePlan.growthAndIncomeHope?.incomeBreakdown && (
                              <div className="text-[#78350F] leading-relaxed">
                                收入构成：{activePlan.growthAndIncomeHope.incomeBreakdown}
                              </div>
                            )}
                            {renderSectionDiff('identityOrGrowth')}
                          </div>
                        )}
                      </section>
                    )}

                    {/* Section 6: Starter Kit */}
                    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                      {renderSectionHeader(
                        'starterKit',
                        hasExistingXhsAccount
                          ? '6. 老号主页焕新建议（昵称 / 头像 / 简介）'
                          : '6. 0 起号开号四件套（昵称 / 头像 / 简介）'
                      )}
                      {editingSection === 'starterKit' ? (
                        <div className="space-y-2.5 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-2">
                              <div>
                                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                                  推荐昵称（每行 1 个，最多 3 个）
                                </label>
                                <textarea
                                  rows={3}
                                  value={nicknamesText}
                                  onChange={(e) => setNicknamesText(e.target.value)}
                                  className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                                  头像拍摄方向
                                </label>
                                <input
                                  value={avatarDirection}
                                  onChange={(e) => setAvatarDirection(e.target.value)}
                                  className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                                高转化四行简介（每行 1 句）
                              </label>
                              <textarea
                                rows={6}
                                value={bioLinesText}
                                onChange={(e) => setBioLinesText(e.target.value)}
                                className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                              />
                            </div>
                          </div>
                          {renderSectionEditActions('starterKit')}
                        </div>
                      ) : (
                        <div className="space-y-2.5 text-[12.5px]">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-2">
                              <div>
                                <div className="text-[11px] text-[#64748B] mb-1">推荐昵称</div>
                                <div className="flex flex-wrap gap-1.5">
                                  {(activePlan.starterKit?.suggestedNicknames || []).length > 0 ? (
                                    (activePlan.starterKit?.suggestedNicknames || []).map((n, i) => (
                                      <span
                                        key={i}
                                        className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#0F172A] font-medium"
                                      >
                                        {n}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-[#64748B]">（未填写）</span>
                                  )}
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] text-[#64748B] mb-0.5">头像拍摄方向</div>
                                <div className="text-[#334155] leading-relaxed">
                                  {activePlan.starterKit?.avatarDirection || '（未填写）'}
                                </div>
                              </div>
                            </div>
                            <div className="bg-white rounded-lg border border-[#E2E8F0] p-3">
                              <div className="text-[11px] text-[#64748B] mb-1">四行简介</div>
                              <div className="text-[#1E293B] space-y-1 leading-relaxed">
                                {(activePlan.starterKit?.bioLines || []).length > 0 ? (
                                  (activePlan.starterKit?.bioLines || []).map((line, i) => (
                                    <div key={i}>{line}</div>
                                  ))
                                ) : (
                                  <span className="text-[#64748B]">（未填写）</span>
                                )}
                              </div>
                            </div>
                          </div>
                          {renderSectionDiff('starterKit')}
                        </div>
                      )}
                    </section>

                    {/* Section 7: Daily Collaboration Guide */}
                    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                      {renderSectionHeader('dailyGuide', '7. 每天 3 分钟博主怎么配合')}
                      {editingSection === 'dailyGuide' ? (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={4}
                            value={dailyGuideText}
                            onChange={(e) => setDailyGuideText(e.target.value)}
                            placeholder="每行 1 条"
                            className="ts-input w-full px-3 py-2 text-[12.5px] min-h-[96px] leading-relaxed bg-white"
                          />
                          {renderSectionEditActions('dailyGuide')}
                        </div>
                      ) : (
                        <div>
                          {(activePlan.dailyCollaborationGuide || []).length > 0 ? (
                            <ol className="list-decimal pl-5 space-y-1 text-[13px] text-[#334155] leading-relaxed">
                              {(activePlan.dailyCollaborationGuide || []).map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                            </ol>
                          ) : (
                            <div className="text-[12.5px] text-[#64748B]">（未填写）</div>
                          )}
                          {renderSectionDiff('dailyGuide')}
                        </div>
                      )}
                    </section>

                    {/* Collapsible Full Revision History */}
                    {planRevisions.length > 0 && (
                      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowAllRevisions((v) => !v)}
                          className="w-full px-4 py-2.5 flex items-center justify-between text-left bg-[#F8FAFC] hover:bg-[#F1F5F9] cursor-pointer"
                        >
                          <span className="text-[12px] font-semibold text-[#334155] inline-flex items-center gap-1.5">
                            <History className="w-3.5 h-3.5 text-[#E11D48]" />
                            人工修订留痕记录（共 {planRevisions.length} 条 · 已存档供后续 AI 学习）
                          </span>
                          {showAllRevisions ? (
                            <ChevronUp className="w-4 h-4 text-[#64748B]" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#64748B]" />
                          )}
                        </button>
                        {showAllRevisions && (
                          <div className="divide-y divide-[#E2E8F0] max-h-72 overflow-y-auto">
                            {planRevisions
                              .slice()
                              .reverse()
                              .map((rev) => (
                                <div key={rev.id} className="p-3 text-[12px] space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-[#0F172A]">
                                      {rev.fieldLabel}
                                    </span>
                                    <span className="text-[10.5px] text-[#64748B] font-num">
                                      {rev.editedBy} · {rev.editedAt}
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">
                                    <div className="rounded bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5 text-[#64748B]">
                                      <span className="font-medium mr-1">AI 原稿:</span>
                                      <span className="whitespace-pre-line break-words">
                                        {formatPlanValueForDisplay(rev.aiOriginalValue)}
                                      </span>
                                    </div>
                                    <div className="rounded bg-[#ECFDF5] border border-[#BBF7D0] px-2.5 py-1.5 text-[#0F172A]">
                                      <span className="font-medium text-[#065F46] mr-1">
                                        人工改为:
                                      </span>
                                      <span className="whitespace-pre-line break-words">
                                        {formatPlanValueForDisplay(rev.revisedValue)}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--line)]">
                  <div className="text-[12px] text-[#475569]">
                    {activePlan?.confirmedAt ? (
                      <span className="text-[#065F46] inline-flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        博主本人已于 {activePlan.confirmedAt} 确认开跑
                      </span>
                    ) : activePlan?.activatedByAdmin ? (
                      <span className="text-[#065F46] inline-flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已由 {activePlan.activatedByAdmin} 于{' '}
                        {activePlan.activatedAt || activePlan.sentAt} 直接激活开跑
                      </span>
                    ) : activePlan?.sentAt ? (
                      <span>已于 {activePlan.sentAt} 下发给博主，等待确认</span>
                    ) : (
                      <span>当前为草稿态，博主端尚不可见</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {editingSection && (
                      <span className="text-[11px] text-[#92400E]">请先保存或取消当前修改</span>
                    )}
                    <button
                      type="button"
                      disabled={!activePlan || savingPlan || dispatchingPlan || editingSection !== null}
                      onClick={handleDispatchPlan}
                      className="ts-btn-accent px-5 py-2 text-[13px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {dispatchingPlan
                        ? '同步中...'
                        : selectedCreator.onboardingStatus === 'active'
                          ? '更新规划并同步博主端'
                          : selectedCreator.entryType === 'org'
                            ? '确认规划并直接激活该员工今日任务'
                            : '确认并下发规划书给博主'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mode 2: Organization Matrix Overview & Invite Code Management */}
      {viewMode === 'matrix' && (
        <div className="space-y-4">
          {/* Quick Create Partner Org (Super Admin only) */}
          {isSuperAdmin && (
            <form
              onSubmit={handleCreateOrg}
              className="bg-white rounded-xl border border-[var(--line)] p-4 flex flex-wrap items-end gap-3"
            >
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[12px] font-medium text-[#334155] mb-1">
                  新增合作机构名称
                </label>
                <input
                  value={newOrgName}
                  onChange={(e) => setNewOrgName(e.target.value)}
                  placeholder="例如：星河烘焙连锁 / 拾光服装工作室"
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>
              <div className="w-48">
                <label className="block text-[12px] font-medium text-[#334155] mb-1">所属行业</label>
                <input
                  value={newOrgIndustry}
                  onChange={(e) => setNewOrgIndustry(e.target.value)}
                  placeholder="如：手作烘焙 / 穿搭买手"
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>
              <button
                type="submit"
                disabled={creatingOrg || !newOrgName.trim()}
                className="ts-btn-primary px-4 py-2 text-[13px] cursor-pointer disabled:opacity-50"
              >
                {creatingOrg ? '创建中...' : '+ 新建合作机构并生成机构码'}
              </button>
            </form>
          )}

          {partnerOrgs.map((org) => {
            const members = humanCreators.filter((c) => c.orgId === org.id);
            const isEditingToken = editingTokenOrgId === org.id;
            const isEditingProfile = editingProfileOrgId === org.id;
            return (
              <div
                key={org.id}
                className="bg-white rounded-xl border border-[var(--line)] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[16px] font-semibold text-[#0F172A]">{org.orgName}</h3>
                      <span className="px-2 py-0.5 rounded-full bg-[#F3F5F8] text-[12px] text-[#475569]">
                        {org.industry}
                      </span>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-[4px] font-medium ${
                          org.orgType === 'mcn'
                            ? 'bg-[#FFF1F2] text-[#BE123C]'
                            : 'bg-white border border-[#E2E8F0] text-[#475569]'
                        }`}
                      >
                        {org.orgType === 'mcn' ? 'MCN 三段式' : '企业门店 KOS'}
                      </span>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={updatingOrgId === org.id}
                          onClick={() => handleToggleOrgType(org)}
                          className="ts-btn-secondary px-2 py-0.5 text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          {updatingOrgId === org.id
                            ? '切换中...'
                            : org.orgType === 'mcn'
                              ? '切回 KOS'
                              : '设为 MCN'}
                        </button>
                      )}
                      <span className="text-[12px] text-[#475569]">员工矩阵：{members.length} 人</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-2 text-[12px]">
                      <span className="text-[#475569]">机构专属机构码：</span>
                      {isEditingToken && isSuperAdmin ? (
                        <>
                          <input
                            value={editingTokenValue}
                            onChange={(e) => setEditingTokenValue(e.target.value)}
                            className="ts-input px-2.5 py-1 text-[12px] font-mono w-40"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveOrgToken(org.id, false)}
                            className="ts-btn-primary px-2.5 py-1 text-[12px] cursor-pointer"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTokenOrgId('')}
                            className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <>
                          <code className="px-2.5 py-1 rounded bg-[#FFF1F2] text-[#E11D48] font-mono font-semibold">
                            {org.inviteToken}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText(org.inviteToken, '机构码')}
                            className="ts-btn-secondary px-2 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            复制
                          </button>
                          <button
                            type="button"
                            disabled={inviteLoadingOrgId === org.id}
                            onClick={() => loadOrgInviteAssets(org.id, true)}
                            className="ts-btn-secondary px-2 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Link2 className="w-3 h-3 text-[#E11D48]" />
                            {inviteLoadingOrgId === org.id ? '获取中...' : '刷新群邀请链接/码'}
                          </button>
                          {isSuperAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTokenOrgId(org.id);
                                  setEditingTokenValue(org.inviteToken);
                                }}
                                className="ts-btn-secondary px-2 py-1 text-[11px] cursor-pointer"
                              >
                                修改
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveOrgToken(org.id, true)}
                                className="ts-btn-secondary px-2 py-1 text-[11px] cursor-pointer"
                              >
                                随机换新码
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingProfile) {
                                    setEditingProfileOrgId('');
                                  } else {
                                    setEditingProfileOrgId(org.id);
                                    setOrgSellingPointsInput((org.coreSellingPoints || []).join('、'));
                                    setOrgKeywordsInput((org.seoKeywords || []).join('、'));
                                    setOrgForbiddenInput((org.forbiddenWords || []).join('、'));
                                  }
                                }}
                                className="ts-btn-secondary px-2 py-1 text-[11px] cursor-pointer"
                              >
                                {isEditingProfile ? '收起品牌词库' : '编辑卖点/违禁词'}
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onGoDispatchTask && (
                      <button
                        type="button"
                        disabled={members.length === 0}
                        onClick={() => onGoDispatchTask(members[0]?.id, org.id)}
                        className="ts-btn-secondary px-3 py-2 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        去为该机构派发任务 →
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={matrixBusyOrgId === org.id || members.length === 0}
                      onClick={() => handleGenerateOrgMatrix(org)}
                      className="ts-btn-accent px-4 py-2 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      {matrixBusyOrgId === org.id
                        ? '排布中...'
                        : 'AI 一键排布全机构差异化矩阵人设'}
                    </button>
                  </div>
                </div>

                {/* Inline WeChat group invite link & permanent mini-program code */}
                {(() => {
                  const assets = inviteAssetsMap[org.id];
                  const isLoadingAssets = inviteLoadingOrgId === org.id;
                  return (
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex-1 min-w-[260px] space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[12px] font-semibold text-[#0F172A] inline-flex items-center gap-1">
                            <Link2 className="w-3.5 h-3.5 text-[#E11D48]" />
                            微信群免输码直达邀请链接
                          </span>
                          <div className="inline-flex rounded-[6px] border border-[#E2E8F0] bg-white p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                setInviteEnvVersion('release');
                                void loadOrgInviteAssets(org.id, true, 'release');
                              }}
                              className={`px-2 py-0.5 rounded-[4px] cursor-pointer ${
                                inviteEnvVersion === 'release'
                                  ? 'bg-[#0F172A] text-white font-semibold'
                                  : 'text-[#475569]'
                              }`}
                            >
                              正式版（对外发群）
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setInviteEnvVersion('trial');
                                void loadOrgInviteAssets(org.id, true, 'trial');
                              }}
                              className={`px-2 py-0.5 rounded-[4px] cursor-pointer ${
                                inviteEnvVersion === 'trial'
                                  ? 'bg-[#E11D48] text-white font-semibold'
                                  : 'text-[#475569]'
                              }`}
                            >
                              体验版（审核前自测）
                            </button>
                          </div>
                          {assets?.urlLink && (
                            <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[11px] font-medium">
                              {assets.urlLinkEnvVersion === 'trial' ? '体验版' : '正式版'} · {assets.expiresInDays || 30}天有效
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          正式版链接会拉起微信已发布线上版；若 v3.2.4 尚未审核发布，请先在微信公众平台设为体验版后切至「体验版」自测。
                        </div>
                        {isLoadingAssets && !assets ? (
                          <div className="text-[12px] text-[#64748B]">正在获取微信群邀请链接与永久小程序码…</div>
                        ) : assets?.urlLink ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="px-2.5 py-1 rounded bg-white border border-[#E2E8F0] text-[12px] font-mono text-[#0F172A] select-all">
                              {assets.urlLink}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyText(assets.urlLink, '微信群邀请链接')}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              复制链接
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(assets.inviteCopyText, '微信群完整邀请话术')}
                              className="ts-btn-accent px-2.5 py-1 text-[11.5px] cursor-pointer"
                            >
                              一键复制群话术
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#92400E]">
                            <span>{assets?.urlLinkWarning || '暂未生成微信群直达链接'}</span>
                            <button
                              type="button"
                              onClick={() => loadOrgInviteAssets(org.id, true)}
                              className="ts-btn-secondary px-2 py-0.5 text-[11px] cursor-pointer"
                            >
                              重新生成
                            </button>
                          </div>
                        )}
                      </div>

                      {assets?.wxaCodeUrl ? (
                        <div className="flex items-center gap-3 shrink-0">
                          <img
                            src={assets.wxaCodeUrl}
                            alt={`${org.orgName}永久机构小程序码`}
                            className="w-16 h-16 rounded-lg bg-white border border-[#E2E8F0] object-contain"
                          />
                          <div className="space-y-1">
                            <div className="text-[12px] font-semibold text-[#0F172A]">永久机构小程序码</div>
                            <a
                              href={assets.wxaCodeUrl}
                              download={`showme-${org.inviteToken}-wxacode.png`}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              下载 PNG
                            </a>
                          </div>
                        </div>
                      ) : assets?.wxaCodeWarning ? (
                        <div className="text-[11.5px] text-[#92400E] shrink-0">
                          小程序码：{assets.wxaCodeWarning}
                        </div>
                      ) : null}
                    </div>
                  );
                })()}

                {isSuperAdmin && isEditingProfile && (
                  <div className="rounded-xl bg-[#F3F5F8] p-4 space-y-3 border border-[var(--line)]">
                    <div className="text-[12px] font-semibold text-[#0F172A]">
                      编辑「{org.orgName}」品牌卖点、SEO 关键词与自定义违禁词（顿号或逗号分隔）
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#475569] mb-1">核心卖点</label>
                        <input
                          value={orgSellingPointsInput}
                          onChange={(e) => setOrgSellingPointsInput(e.target.value)}
                          placeholder="如：纯动物奶油、当日现烤"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#475569] mb-1">SEO 关键词</label>
                        <input
                          value={orgKeywordsInput}
                          onChange={(e) => setOrgKeywordsInput(e.target.value)}
                          placeholder="如：手作巴斯克、本地探店"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#475569] mb-1">机构专属违禁词</label>
                        <input
                          value={orgForbiddenInput}
                          onChange={(e) => setOrgForbiddenInput(e.target.value)}
                          placeholder="如：全网第一、100%有效"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingProfileOrgId('')}
                        className="ts-btn-secondary px-3 py-1 text-[12px] cursor-pointer"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={savingOrgProfile}
                        onClick={() => handleSaveOrgProfile(org.id)}
                        className="ts-btn-primary px-3.5 py-1 text-[12px] cursor-pointer"
                      >
                        {savingOrgProfile ? '保存中...' : '保存机构词库'}
                      </button>
                    </div>
                  </div>
                )}

                {members.length === 0 ? (
                  <div className="text-[12px] text-[#475569] bg-[#F3F5F8] rounded-lg p-3">
                    暂无员工加入。把机构码 <strong>{org.inviteToken}</strong> 发给该机构员工，在 ShowMe 小程序输入即可自动入驻该矩阵。
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12px] border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--line)] text-[#475569]">
                          <th className="py-2 pr-3 font-medium">员工 / 岗位</th>
                          <th className="py-2 pr-3 font-medium">拍摄底线</th>
                          <th className="py-2 pr-3 font-medium">分配矩阵角色</th>
                          <th className="py-2 pr-3 font-medium">账号定位</th>
                          <th className="py-2 pr-3 font-medium">状态</th>
                          <th className="py-2 font-medium text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--line)]">
                        {members.map((m) => {
                          const st = m.onboardingStatus || 'active';
                          const badge = STATUS_BADGE[st] || STATUS_BADGE.active;
                          const b = m.onboardingProfile?.boundaries;
                          return (
                            <tr key={m.id}>
                              <td className="py-2.5 pr-3">
                                <div className="font-medium text-[#0F172A]">{m.name}</div>
                                <div className="text-[11px] text-[#475569]">
                                  {m.onboardingProfile?.occupationDetail || m.roleTitle}
                                </div>
                              </td>
                              <td className="py-2.5 pr-3">
                                {b ? (
                                  <div className="flex flex-wrap gap-1">
                                    <span className="px-1.5 py-0.5 rounded bg-[#F3F5F8]">
                                      {b.canShowFace ? '可露脸' : '不露脸'}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-[#F3F5F8]">
                                      {b.canRecordVoice ? '可出声' : '不出声'}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-[#F3F5F8]">
                                      {b.canShootWorkplace ? '可拍现场' : '仅居家'}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-[#64748B]">默认</span>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 font-medium text-[#0F172A]">
                                {m.accountPlan?.matrixRole || '待分配'}
                              </td>
                              <td className="py-2.5 pr-3 text-[#334155] max-w-[260px] truncate">
                                {m.accountPlan?.positioningTitle || m.niche || '待规划'}
                              </td>
                              <td className="py-2.5 pr-3">
                                <span className={`px-2 py-0.5 rounded border text-[11px] ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              </td>
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedId(m.id);
                                    setFilterStatus('all');
                                    setViewMode('creator');
                                  }}
                                  className="ts-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                                >
                                  审阅 / 下发
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* Mode 3: Operator Knowledge Base (SOP + Viral Templates, Super Admin only) */}
      {viewMode === 'kb' && isSuperAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 bg-white rounded-xl border border-[var(--line)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#0F172A]">
                  操盘手自由心法 SOP 文档框
                </h3>
                <p className="text-[12px] text-[#475569] mt-0.5">
                  直接粘贴你们团队的小红书起号方法论、变现口径与避坑铁律，AI 实时出蓝图时会自动引用
                </p>
              </div>
            </div>
            <textarea
              rows={16}
              value={kbSopText}
              onChange={(e) => setKbSopText(e.target.value)}
              placeholder="在此输入或粘贴起号心法 SOP..."
              className="ts-input w-full px-3 py-2.5 text-[13px] leading-relaxed"
            />
            <button
              type="button"
              disabled={savingKb}
              onClick={handleSaveKb}
              className="ts-btn-accent w-full py-2.5 text-[13px] cursor-pointer"
            >
              {savingKb ? '保存中...' : '保存起号心法知识库（立即生效）'}
            </button>
          </div>

          <div className="lg:col-span-7 bg-white rounded-xl border border-[var(--line)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#0F172A]">
                  结构化爆款题型模板库
                </h3>
                <p className="text-[12px] text-[#475569] mt-0.5">
                  个人博主点解锁时，AI 会结合此处启用的爆款题型公式为其定制内容支柱与选题方向
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleAddKbTemplate}
                  className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新增题型卡
                </button>
                <button
                  type="button"
                  disabled={savingKb}
                  onClick={handleSaveKb}
                  className="ts-btn-primary px-3.5 py-1.5 text-[12px] cursor-pointer"
                >
                  {savingKb ? '保存中...' : '保存知识库配置'}
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {kbTemplates.map((tpl, idx) => (
                <div
                  key={tpl.id}
                  className="rounded-xl border border-[var(--line)] bg-[#F3F5F8] p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1">
                      <input
                        type="checkbox"
                        checked={tpl.enabled}
                        onChange={(e) => {
                          const next = [...kbTemplates];
                          next[idx] = { ...next[idx], enabled: e.target.checked };
                          setKbTemplates(next);
                        }}
                      />
                      <input
                        value={tpl.name}
                        onChange={(e) => {
                          const next = [...kbTemplates];
                          next[idx] = { ...next[idx], name: e.target.value };
                          setKbTemplates(next);
                        }}
                        placeholder="题型名称"
                        className="ts-input px-2.5 py-1 text-[13px] font-semibold bg-white flex-1"
                      />
                      <input
                        value={tpl.applicableIndustries}
                        onChange={(e) => {
                          const next = [...kbTemplates];
                          next[idx] = { ...next[idx], applicableIndustries: e.target.value };
                          setKbTemplates(next);
                        }}
                        placeholder="适用行业"
                        className="ts-input px-2.5 py-1 text-[12px] bg-white w-44"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setKbTemplates((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-[#64748B] hover:text-[#BE123C] p-1 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <input
                    value={tpl.hookFormula}
                    onChange={(e) => {
                      const next = [...kbTemplates];
                      next[idx] = { ...next[idx], hookFormula: e.target.value };
                      setKbTemplates(next);
                    }}
                    placeholder="爆款标题钩子公式..."
                    className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                  />
                  <input
                    value={tpl.structureGuide}
                    onChange={(e) => {
                      const next = [...kbTemplates];
                      next[idx] = { ...next[idx], structureGuide: e.target.value };
                      setKbTemplates(next);
                    }}
                    placeholder="内容结构与实拍引导..."
                    className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2 border-t border-[var(--line)]">
              <button
                type="button"
                disabled={savingKb}
                onClick={handleSaveKb}
                className="ts-btn-primary px-5 py-2 text-[13px] cursor-pointer"
              >
                {savingKb ? '保存中...' : '保存全部题型模板'}
              </button>
            </div>
          </div>
        </div>
      )}
      </main>
    </div>
  );
};
