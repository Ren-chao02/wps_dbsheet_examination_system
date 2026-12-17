import { Router, Request, Response } from 'express';
import { authenticate, authorize } from '../middleware/auth';
import {
  CAPABILITY_GRAPH,
  ALL_DOMAINS,
  DOMAIN_LABELS,
  capabilitiesByDomain,
  type CapabilityDomain,
} from '../data/capability-graph';

export const capabilityRouter = Router();

// 能力图谱是出题辅助工具，仅教师/管理员可访问
capabilityRouter.use(authenticate);
capabilityRouter.use(authorize('teacher', 'admin'));

// 合法域集合，用于 :domain 参数校验
const VALID_DOMAINS = new Set<string>(ALL_DOMAINS);

// WPS v7 多维表格接口不支持的视图能力点（仅支持 Grid/Kanban/Gallery/Form/Gantt/Query）
const UNSUPPORTED_WPS_CAPABILITY_IDS = new Set<string>(['view.calendar', 'view.tree']);

/** 过滤出实测支持全自动阅卷的能力点（?includeAll=true 时可查看全集） */
function filterCapabilities(list: typeof CAPABILITY_GRAPH, includeAll: boolean) {
  if (includeAll) return list;
  return list.filter(c => c.scorable === 'auto' && !UNSUPPORTED_WPS_CAPABILITY_IDS.has(c.id));
}

/**
 * GET /api/capabilities
 * 默认只返回支持全自动阅卷的能力图谱（过滤掉 manual/needsReview 及 WPS v7 不支持的知识点）
 */
capabilityRouter.get('/', (req: Request, res: Response) => {
  const includeAll = req.query.includeAll === 'true';
  const capabilities = filterCapabilities(CAPABILITY_GRAPH, includeAll);
  const domains = ALL_DOMAINS.map(id => ({
    id,
    label: DOMAIN_LABELS[id],
    count: capabilities.filter(c => c.domain === id).length,
  })).filter(d => d.count > 0);

  res.json({
    data: {
      domains,
      capabilities,
    },
    total: capabilities.length,
  });
});

/**
 * GET /api/capabilities/:domain
 * 按域查询能力列表
 *
 * 路径参数：
 * - domain: tables | fields | field_props | views | forms | records
 */
capabilityRouter.get('/:domain', (req: Request, res: Response) => {
  const domain = req.params.domain as CapabilityDomain;

  if (!VALID_DOMAINS.has(domain)) {
    return res.status(400).json({
      message: `无效的域「${domain}」，合法值为：${ALL_DOMAINS.join(', ')}`,
      validDomains: ALL_DOMAINS,
    });
  }

  const includeAll = req.query.includeAll === 'true';
  const capabilities = filterCapabilities(capabilitiesByDomain(domain), includeAll);
  res.json({
    data: {
      domain,
      label: DOMAIN_LABELS[domain],
      capabilities,
    },
    total: capabilities.length,
  });
});
