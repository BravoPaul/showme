import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
} from 'lucide-react';
import {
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
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onKnowledgeBaseChange?: (kb: OperatorKnowledgeBase) => void;
  onGoDispatchTask?: (creatorId?: string, orgId?: string) => void;
  onNotify: (msg: string) => void;
}

type FilterStatus = 'action_needed' | 'plan_sent' | 'active' | 'all';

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
  onCreatorsChange,
  onOrganizationsChange,
  onKnowledgeBaseChange,
  onGoDispatchTask,
  onNotify,
}) => {
  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  const [viewMode, setViewMode] = useState<'creator' | 'matrix' | 'kb'>('creator');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('action_needed');
  const [selectedId, setSelectedId] = useState<string>('');
  const [inviteAssetsMap, setInviteAssetsMap] = useState<Record<string, OrgInviteAssets>>({});
  const [inviteLoadingOrgId, setInviteLoadingOrgId] = useState<string>('');
  const [inviteEnvVersion, setInviteEnvVersion] = useState<'release' | 'trial'>('release');

  // Diagnosis controls
  const [xhsInput, setXhsInput] = useState('');
  const [showManualDiag, setShowManualDiag] = useState(false);
  const [manualBio, setManualBio] = useState('');
  const [manualNotesText, setManualNotesText] = useState('');
  const [diagnosing, setDiagnosing] = useState(false);

  // Plan editor state
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [dispatchingPlan, setDispatchingPlan] = useState(false);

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
    let actionNeeded = 0;
    let planSent = 0;
    let active = 0;
    for (const c of humanCreators) {
      const st = c.onboardingStatus || 'active';
      if (st === 'pending_plan' || st === 'revision_requested') actionNeeded += 1;
      else if (st === 'plan_sent') planSent += 1;
      else active += 1;
    }
    return { actionNeeded, planSent, active, all: humanCreators.length };
  }, [humanCreators]);

  useEffect(() => {
    if (filterStatus === 'action_needed' && counts.actionNeeded === 0 && counts.all > 0) {
      setFilterStatus(counts.planSent > 0 ? 'plan_sent' : 'all');
    }
  }, [counts.actionNeeded, counts.planSent, counts.all, filterStatus]);

  const filteredCreators = useMemo(() => {
    return humanCreators.filter((c) => {
      const st = c.onboardingStatus || 'active';
      if (filterStatus === 'action_needed') {
        return st === 'pending_plan' || st === 'revision_requested';
      }
      if (filterStatus === 'plan_sent') return st === 'plan_sent';
      if (filterStatus === 'active') return st === 'active';
      return true;
    });
  }, [humanCreators, filterStatus]);

  const selectedCreator = useMemo(() => {
    const exact = filteredCreators.find((c) => c.id === selectedId);
    if (exact) return exact;
    return filteredCreators[0] || humanCreators[0] || null;
  }, [filteredCreators, humanCreators, selectedId]);

  useEffect(() => {
    if (!selectedCreator) return;
    if (selectedCreator.id !== selectedId) {
      setSelectedId(selectedCreator.id);
    }
    setXhsInput(selectedCreator.xhsAccountId || selectedCreator.xhsDiagnosis?.rawInput || '');
    setManualBio(selectedCreator.xhsDiagnosis?.profileSnapshot?.bio || '');
    setManualNotesText('');
    setShowManualDiag(false);

    const plan = selectedCreator.accountPlan;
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
        (selectedCreator.orgName ? `${selectedCreator.orgName} · 领航种草官` : '品牌 · 领航种草官')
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
      if (st === 'completed') {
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
    setGeneratingPlan(true);
    try {
      const res = await api.adminGenerateCreatorPlan(selectedCreator.id);
      onCreatorsChange(res.creators);
      onNotify(`已为「${selectedCreator.name}」重新生成《账号定位与起号规划书》初稿`);
    } catch (err: any) {
      onNotify(err?.message || '生成规划书失败');
    } finally {
      setGeneratingPlan(false);
    }
  };

  const buildPlanPayload = (): Partial<AccountPositioningPlan> => {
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
    const cleanGuide = dailyGuideText
      .split(/\r?\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);
    const isOrgMember = Boolean(
      selectedCreator &&
        (selectedCreator.entryType === 'org' ||
          (selectedCreator.orgId && selectedCreator.orgId !== 'org-individual'))
    );
    return {
      positioningTitle: positioningTitle.trim(),
      matrixRole: matrixRole.trim(),
      whatWeBuild: whatWeBuild.trim(),
      visualFormat: visualFormat.trim(),
      whyThisDirection: whyThisDirection.trim(),
      ...(isOrgMember
        ? {
            orgBrandCard: {
              honorTitle: orgHonorTitle.trim(),
              roleBadge: orgRoleBadge.trim() || matrixRole.trim() || '品牌领航种草官',
              dutyVision: selectedCreator?.accountPlan?.orgBrandCard?.dutyVision || '',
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
          }),
      contentPillars: pillars.filter((p) => p.title.trim()),
      starterKit: {
        suggestedNicknames: cleanNicknames,
        avatarDirection: avatarDirection.trim(),
        bioLines: cleanBioLines,
      },
      dailyCollaborationGuide: cleanGuide,
    };
  };

  const handleSavePlan = async (dispatchToCreator: boolean) => {
    if (!selectedCreator) return;
    if (!positioningTitle.trim() || !whatWeBuild.trim()) {
      onNotify('请先填写「账号一句话定位」与「我们会把你的账号做成什么样」');
      return;
    }
    if (dispatchToCreator) setDispatchingPlan(true);
    else setSavingPlan(true);
    try {
      const isOrgEmployee = selectedCreator.entryType === 'org';
      const res = await api.adminSaveCreatorAccountPlan(selectedCreator.id, {
        ...buildPlanPayload(),
        dispatchToCreator,
        activateDirectly: dispatchToCreator && isOrgEmployee,
      });
      onCreatorsChange(res.creators);
      if (dispatchToCreator) {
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
      } else {
        onNotify('规划书草稿已保存');
      }
    } catch (err: any) {
      onNotify(err?.message || '保存规划书失败');
    } finally {
      setSavingPlan(false);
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

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 56px mode & filter bar (Direction C) */}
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

      <main className="flex-1 p-3 space-y-3">

      {/* Mode 1: Single Creator Review & Reverse Plan Studio */}
      {viewMode === 'creator' && (
        <div className="space-y-4">
          {/* Creator Selector Strip */}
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

          {selectedCreator && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left Column: Icebreaker Profile + JustOneAPI Diagnosis */}
              <div className="lg:col-span-5 space-y-4">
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

                {/* Step 0 Icebreaker Profile */}
                <div className="bg-white rounded-xl border border-[var(--line)] p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[15px] font-semibold text-[#0F172A]">
                        {selectedCreator.name} · 第 0 步破冰画像
                      </h3>
                      <p className="text-[12px] text-[#475569] mt-0.5">
                        {selectedCreator.entryType === 'individual' ||
                        selectedCreator.accountType === 'individual' ||
                        !selectedCreator.orgId ||
                        selectedCreator.orgId === 'org-individual'
                          ? '独立个人博主'
                          : `合作机构：${selectedCreator.orgName || '未分配'}`}
                        {' · '}
                        {selectedCreator.hasXhsAccount !== false &&
                        Boolean(
                          selectedCreator.hasXhsAccount ||
                            selectedCreator.xhsAccountId ||
                            selectedCreator.xhsHandle ||
                            Number(selectedCreator.xhsFollowers || 0) > 0
                        )
                          ? '已有小红书老号'
                          : '0 起号新博主（未注册）'}
                        {' · '}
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

                  {prof ? (
                    <div className="space-y-2.5 text-[13px]">
                      <div className="bg-[#F3F5F8] rounded-lg p-3">
                        <div className="text-[11px] text-[#475569]">Q1 职业大类与具体岗位</div>
                        <div className="font-medium text-[#0F172A] mt-0.5">
                          {prof.occupationCategory} · {prof.occupationDetail}
                        </div>
                      </div>
                      <div className="bg-[#F3F5F8] rounded-lg p-3">
                        <div className="text-[11px] text-[#475569] mb-1.5">Q2 外在或特长亮点</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(prof.strengths || []).map((s) => (
                            <span
                              key={s}
                              className="px-2 py-0.5 rounded-md bg-white border border-[var(--line)] text-[12px] text-[#0F172A]"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="bg-[#F3F5F8] rounded-lg p-3">
                        <div className="text-[11px] text-[#475569] mb-1.5">
                          Q3 不可逾越的拍摄底线（任务引擎硬卡控）
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <span
                            className={`px-2 py-1 rounded-md text-[12px] font-medium ${
                              prof.boundaries?.canShowFace
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FFF1F2] text-[#BE123C]'
                            }`}
                          >
                            {prof.boundaries?.canShowFace ? '可真人露脸' : '严禁露脸（仅手/物/背影）'}
                          </span>
                          <span
                            className={`px-2 py-1 rounded-md text-[12px] font-medium ${
                              prof.boundaries?.canRecordVoice
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FFF1F2] text-[#BE123C]'
                            }`}
                          >
                            {prof.boundaries?.canRecordVoice ? '可语音出声' : '不出声（仅打字）'}
                          </span>
                          <span
                            className={`px-2 py-1 rounded-md text-[12px] font-medium ${
                              prof.boundaries?.canShootWorkplace
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FFF1F2] text-[#BE123C]'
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
                    <div className="text-[12px] text-[#475569] bg-[#F3F5F8] rounded-lg p-3">
                      该博主为历史后台建档账号（赛道：{selectedCreator.niche || selectedCreator.roleTitle}），可直接为其生成或升级《账号定位与起号规划书》。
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

              {/* Right Column: Editable Account Positioning Plan */}
              <div className="lg:col-span-7 bg-white rounded-xl border border-[var(--line)] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-[#E11D48]" />
                      《账号定位与起号规划书》编辑器
                    </h3>
                    <p className="text-[12px] text-[#475569] mt-0.5">
                      确认下发后，博主将在小程序看到清晰版规划书并点击确认开启第 1 天定制任务
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingPlan}
                    onClick={handleRegeneratePlan}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    {generatingPlan ? 'AI 生成中...' : 'AI 重新生成初稿'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[12px] font-medium text-[#334155] mb-1">
                      1. 账号一句话定位
                    </label>
                    <input
                      value={positioningTitle}
                      onChange={(e) => setPositioningTitle(e.target.value)}
                      placeholder="例如：不露脸原相机实拍｜一线皮肤管理师精简避坑号"
                      className="ts-input w-full px-3 py-2 text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#334155] mb-1">
                      矩阵角色分工
                    </label>
                    <input
                      value={matrixRole}
                      onChange={(e) => setMatrixRole(e.target.value)}
                      placeholder="如：一线专业拆解主理人"
                      className="ts-input w-full px-3 py-2 text-[13px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#334155] mb-1">
                    2. 我们会把你的账号做成什么样（让博主一眼看懂未来主页）
                  </label>
                  <textarea
                    rows={4}
                    value={whatWeBuild}
                    onChange={(e) => setWhatWeBuild(e.target.value)}
                    className="ts-input w-full px-3 py-2 text-[13px] min-h-[96px] leading-relaxed"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#334155] mb-1">
                    出镜与画面形式（严格遵守博主拍摄底线）
                  </label>
                  <input
                    value={visualFormat}
                    onChange={(e) => setVisualFormat(e.target.value)}
                    className="ts-input w-full px-3 py-2 text-[13px]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#334155] mb-1.5">
                    3. 三大内容栏目配比
                  </label>
                  <div className="space-y-2">
                    {pillars.map((p, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2">
                        <input
                          value={p.ratio}
                          onChange={(e) => {
                            const next = [...pillars];
                            next[idx] = { ...next[idx], ratio: e.target.value };
                            setPillars(next);
                          }}
                          className="ts-input col-span-2 px-2 py-1.5 text-[12px] font-num"
                          placeholder="50%"
                        />
                        <input
                          value={p.title}
                          onChange={(e) => {
                            const next = [...pillars];
                            next[idx] = { ...next[idx], title: e.target.value };
                            setPillars(next);
                          }}
                          className="ts-input col-span-4 px-2.5 py-1.5 text-[12px]"
                          placeholder="栏目名称"
                        />
                        <input
                          value={p.example}
                          onChange={(e) => {
                            const next = [...pillars];
                            next[idx] = { ...next[idx], example: e.target.value };
                            setPillars(next);
                          }}
                          className="ts-input col-span-6 px-2.5 py-1.5 text-[12px]"
                          placeholder="示例选题标题"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#334155] mb-1">
                    4. 为什么要做成这样（向博主解释底层逻辑与变现/获客路径）
                  </label>
                  <textarea
                    rows={4}
                    value={whyThisDirection}
                    onChange={(e) => setWhyThisDirection(e.target.value)}
                    className="ts-input w-full px-3 py-2 text-[13px] min-h-[96px] leading-relaxed"
                  />
                </div>

                {selectedCreator.entryType === 'org' ||
                (selectedCreator.orgId && selectedCreator.orgId !== 'org-individual') ? (
                  <div className="bg-[#FFF1F2] border border-[#FECDD3] rounded-xl p-3.5 space-y-2.5">
                    <div className="text-[12px] font-semibold text-[#BE123C]">
                      机构领航种草官荣誉卡配置（机构员工专属，不展示个人外部商单收入）
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-[#475569] mb-1">荣誉主头衔</label>
                        <input
                          value={orgHonorTitle}
                          onChange={(e) => setOrgHonorTitle(e.target.value)}
                          placeholder="如：山野肌研所 · 领航种草官"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#475569] mb-1">
                          角色身份子徽章（与老板看板同步）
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
                      <label className="block text-[11px] text-[#475569] mb-1">机构团队激励说明</label>
                      <input
                        value={orgIncentiveRule}
                        onChange={(e) => setOrgIncentiveRule(e.target.value)}
                        placeholder="如：每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选"
                        className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-3.5 space-y-2.5">
                    <div className="text-[12px] font-semibold text-[#92400E]">
                      粉丝量与变现月收入预期（独立个人博主专属）
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        value={day30Target}
                        onChange={(e) => setDay30Target(e.target.value)}
                        placeholder="30天粉丝目标（如：1,200~3,000精准粉）"
                        className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
                      />
                      <input
                        value={day90Target}
                        onChange={(e) => setDay90Target(e.target.value)}
                        placeholder="90天粉丝目标（如：6,000~15,000活粉）"
                        className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
                      />
                      <input
                        value={monthlyIncomeRange}
                        onChange={(e) => setMonthlyIncomeRange(e.target.value)}
                        placeholder="预估月收入（如：¥3,500 ~ ¥12,000/月）"
                        className="ts-input px-2.5 py-1.5 text-[12px] bg-white font-semibold"
                      />
                    </div>
                    <input
                      value={incomeBreakdown}
                      onChange={(e) => setIncomeBreakdown(e.target.value)}
                      placeholder="收入构成说明（如：蒲公英报备商单 + 橱窗带货 + 本职咨询转化）"
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F3F5F8] p-3.5 rounded-xl">
                  <div className="space-y-2">
                    <div className="text-[12px] font-semibold text-[#0F172A]">
                      {selectedCreator.hasXhsAccount
                        ? '老号主页焕新建议（推荐昵称，每行 1 个）'
                        : '0 起号开号四件套 · 推荐昵称（每行 1 个）'}
                    </div>
                    <textarea
                      rows={3}
                      value={nicknamesText}
                      onChange={(e) => setNicknamesText(e.target.value)}
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    />
                    <div className="text-[12px] font-semibold text-[#0F172A]">头像拍摄方向</div>
                    <input
                      value={avatarDirection}
                      onChange={(e) => setAvatarDirection(e.target.value)}
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="text-[12px] font-semibold text-[#0F172A]">
                      高转化四行简介（每行 1 句，博主可一键复制）
                    </div>
                    <textarea
                      rows={6}
                      value={bioLinesText}
                      onChange={(e) => setBioLinesText(e.target.value)}
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#334155] mb-1">
                    5. 每天 3 分钟博主怎么配合（每行 1 条）
                  </label>
                  <textarea
                    rows={4}
                    value={dailyGuideText}
                    onChange={(e) => setDailyGuideText(e.target.value)}
                    className="ts-input w-full px-3 py-2 text-[12px] min-h-[96px] leading-relaxed"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--line)]">
                  <div className="text-[12px] text-[#475569]">
                    {selectedCreator.accountPlan?.confirmedAt ? (
                      <span className="text-[#065F46] inline-flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        博主本人已于 {selectedCreator.accountPlan.confirmedAt} 确认开跑
                      </span>
                    ) : selectedCreator.accountPlan?.activatedByAdmin ? (
                      <span className="text-[#065F46] inline-flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已由 {selectedCreator.accountPlan.activatedByAdmin} 于{' '}
                        {selectedCreator.accountPlan.activatedAt || selectedCreator.accountPlan.sentAt} 直接激活开跑
                      </span>
                    ) : selectedCreator.accountPlan?.sentAt ? (
                      <span>已于 {selectedCreator.accountPlan.sentAt} 下发给博主，等待确认</span>
                    ) : (
                      <span>当前为草稿态，博主端尚不可见</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={savingPlan || dispatchingPlan}
                      onClick={() => handleSavePlan(false)}
                      className="ts-btn-secondary px-4 py-2 text-[13px] cursor-pointer"
                    >
                      {savingPlan ? '保存中...' : '仅保存草稿'}
                    </button>
                    <button
                      type="button"
                      disabled={savingPlan || dispatchingPlan}
                      onClick={() => handleSavePlan(true)}
                      className="ts-btn-accent px-5 py-2 text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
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
                    <div className="flex items-center gap-2">
                      <h3 className="text-[16px] font-semibold text-[#0F172A]">{org.orgName}</h3>
                      <span className="px-2 py-0.5 rounded-full bg-[#F3F5F8] text-[12px] text-[#475569]">
                        {org.industry}
                      </span>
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
