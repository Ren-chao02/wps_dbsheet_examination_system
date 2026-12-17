/**
 * 金山多维表格 API 适配器
 *
 * 封装对 WPS 开放平台服务端 REST API 的调用。
 * 支持两种鉴权方式：
 *   - v7：Bearer JWT（Authorization 头），对应 /v7/coop/dbsheet 路径
 *   - v3：WPS-3 签名（HMAC-SHA1 + MD5），对应 /kopen/office/file 路径
 */

import crypto from 'crypto';
import { config } from '../../config';

// 默认使用 v7 API
const V7_API_BASE = 'https://openapi.wps.cn/v7/coop/dbsheet';
const V3_API_BASE = 'https://openapi.wps.cn/kopen/office/file';

// ============================================================
// 可靠性保护：超时与翻页上限
// ============================================================

// 所有 WPS 调用都必须显式限时。为什么：Node 的 fetch 默认没有超时，
// WPS 开放平台偶发挂起（连接不响应也不断开）时，判分 Worker（并发 3）
// 会被永久占住、整个阅卷队列停摆；token 刷新卡死则会让全网 WPS 功能瘫痪。
const DEFAULT_TIMEOUT_MS = 10_000;
// 记录读取是判分主链路（大表 + 可能多页请求），给更宽裕的超时
const RECORDS_TIMEOUT_MS = 15_000;

// 翻页安全上限（可通过环境变量放大）：
// 为什么必须有上限——若 WPS 异常返回循环/重复的 page_token，无限翻页会死循环；
// 而对超大表格无上限拉取，会把服务器内存直接打爆。
// 20 页 × 100 条 = 2000 条（再叠加 5000 条总量上限），对考试判分的记录类规则
// （check_record_count / check_record_exists / check_record_value）足够。
const RECORDS_MAX_PAGES = Number(process.env.WPS_RECORDS_MAX_PAGES || 20);
const RECORDS_MAX_TOTAL = Number(process.env.WPS_RECORDS_MAX_TOTAL || 5000);

/**
 * 带超时的 fetch 包装：所有 WPS 请求统一走这里，保证任何调用都不会无限挂起。
 * 若调用方传入了自己的 signal，则与超时 signal 合并（任一先触发即中止）。
 */
async function fetchWithTimeout(
  input: string | URL | Request,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
  try {
    return await fetch(input, { ...init, signal });
  } catch (err: any) {
    // 超时中止时，把 Node 原生的 TimeoutError 转成可读的中文错误，便于路由层提示与日志排查
    if (timeoutSignal.aborted && (err?.name === 'TimeoutError' || err?.name === 'AbortError')) {
      // 带上 cause，排障时还能看到 Node 原生错误与原始堆栈
      throw new Error(`WPS API 请求超时（${timeoutMs / 1000}s）: ${String(input)}`, { cause: err });
    }
    throw err;
  }
}

// ============================================================
// 类型定义
// ============================================================

/**
 * 字段信息 — 涵盖 v7 API 全部 27 种字段类型的属性
 * 参考: https://open.wps.cn/documents/.../parameters-description
 */
export interface FieldInfo {
  id: string;
  name: string;
  type: string;
  required?: boolean;

  // ---- 选择类 (SingleSelect / MultipleSelect) ----
  items?: { value: string; color?: number; id?: string }[];
  allowAddItemWhileInputting?: boolean;

  // ---- 关联 (Link) ----
  linkSheet?: string | number;
  linkView?: string;
  isAuto?: boolean;
  multipleLinks?: boolean;
  linkFilter?: { mode: string; conditions: { current_sheet_field_id: string; link_sheet_field_id: string }[] };

  // ---- 引用 (Lookup) ----
  linkField?: string;
  lookupField?: string;
  aggregation?: string;
  baseType?: string;
  lookupSheetId?: number;

  // ---- 格式控制 (Date / Time / Number / Currency / Percent / Formula / AutoNumber / CreatedTime / LastModifiedTime) ----
  numberFormat?: string;

  // ---- 公式 (Formula) ----
  formula?: string;
  valueType?: string;

  // ---- 等级 (Rating) ----
  maxValue?: number;

  // ---- 唯一性 (MultiLineText / ID / Phone) ----
  uniqueValue?: boolean;

  // ---- 默认值 (Date / Contact) ----
  defaultValueType?: string;
  defaultValue?: string;

  // ---- 超链接 (Url) ----
  displayText?: string;

  // ---- 联系人 (Contact) ----
  multipleContacts?: boolean;
  noticeNewContact?: boolean;

  // ---- 附件 (Attachment) ----
  onlyUploadByCamera?: boolean;

  // ---- 地址 (Address) ----
  addressLevel?: number;
  detailedAddress?: boolean;
  presetAddress?: { detail?: string; districts?: string[] };

  // ---- 最后修改者/时间 (LastModifiedBy / LastModifiedTime) ----
  watchAll?: boolean;
  watchedField?: string[];

  // ---- v7 原始 data 对象（兜底，保留未映射的属性） ----
  data?: Record<string, any>;
}

/** 视图类型枚举 — v7 API 支持 6 种视图 */
export type ViewType = 'Grid' | 'Kanban' | 'Gallery' | 'Form' | 'Gantt' | 'Query';

export interface ViewInfo {
  id: string;
  name: string;
  type: ViewType;
  filter?: {
    mode?: string;
    criteria?: { field: string; operator: string; values: string[] }[];
  };
  sort?: {
    mode?: string;
    conditions?: { field: string; order: string }[];
  };
  group?: {
    mode?: string;
    conditions?: { field: string; order: string }[];
  };
  /** 视图中各字段的显示/隐藏状态（对应 WPS schema 的 fields_attribute） */
  fieldsAttribute?: { field: string; hidden: boolean }[];
}

export interface TableInfo {
  id: number;
  name: string;
  primaryFieldId: string;
  /** WPS 表类型：xlEtDataBaseSheet（数据表） / xlDbDashBoardSheet（仪表盘） */
  sheetType?: string;
  /** 表级记录数（实测表级返回真实条数，视图级 records_count 恒为 0） */
  recordsCount?: number;
  fields: FieldInfo[];
  views: ViewInfo[];
}

export interface SchemaResponse {
  result: number;
  detail: {
    sheets: TableInfo[];
  };
}

export interface RecordInfo {
  id: string;
  fields: Record<string, any>;
}

export interface RecordListResponse {
  result: number;
  detail: {
    fieldsSchema: { id: string; name: string; type: string }[];
    offset: string;
    records: RecordInfo[];
  };
}

// ============================================================
// 适配器类
// ============================================================

export class KingsoftAdapter {
  private fileId: string;
  private accessToken: string;
  private apiSecret: string;
  private apiVersion: 'v3' | 'v7';

  constructor(
    fileId: string,
    accessToken: string,
    apiSecret?: string,
    apiVersion?: 'v3' | 'v7',
  ) {
    this.fileId = fileId;
    this.accessToken = accessToken;
    this.apiSecret = apiSecret || config.kingsoft.apiSecret;
    this.apiVersion = apiVersion || 'v7';
  }

  /** 获取完整 Schema（核心方法） */
  async getSchema(): Promise<SchemaResponse> {
    if (this.apiVersion === 'v7') {
      return this.getSchemaV7();
    }
    return this.request<SchemaResponse>('/schema/query', {});
  }

  /**
   * v7 Schema 获取 + 响应归一化
   * v7 返回 { code, msg, data: { sheets: [...] } }
   * 需转换为 v3 格式 { result, detail: { sheets: [...] } }
   */
  private async getSchemaV7(): Promise<SchemaResponse> {
    const raw = await this.requestV7<any>('/schema/query', {});

    // v7 响应: { code: 0, msg: "", data: { sheets: [...] } }
    if (raw.code !== undefined && raw.code !== 0) {
      throw new Error(`API 返回错误 [/schema/query]: code=${raw.code}, msg=${raw.msg}`);
    }

    const v7data = raw.data || raw.detail || raw;
    const sheets = (v7data.sheets || []).map((sheet: any) => ({
      id: sheet.id,
      name: sheet.name,
      primaryFieldId: sheet.primaryFieldId || sheet.primary_field_id || '',
      sheetType: sheet.sheet_type || sheet.sheetType || undefined,
      recordsCount: sheet.records_count ?? sheet.recordsCount ?? undefined,
      fields: (sheet.fields || []).map((f: any) => {
        const d = f.data || {};  // v7 字段特有属性嵌套在 data 中
        return {
          id: f.id,
          name: f.name,
          type: f.type,
          // 必须连 d.required 一起看：实测 v7 把字段配置都放在 data 里
          // （formula / number_format / default_value 都在那），顶层只有 name/type/id/data。
          // 原来的 `f.required ?? false` 不查 data，会把「已设为必填」的字段报成未必填 ——
          // 见 check_field_required。这一改只会多拿到正确值，拿不到时行为与原来一致。
          required: f.required ?? d.required ?? false,

          // 选择类 (SingleSelect / MultipleSelect)
          items: f.items || d.items || undefined,
          allowAddItemWhileInputting: f.allowAddItemWhileInputting ?? d.allow_add_item_while_inputting ?? undefined,

          // 关联 (Link / OneWayLink)：实测 OneWayLink 在 data 中用驼峰 linkSheet / multipleLinks
          linkSheet: f.linkSheet ?? d.linkSheet ?? d.link_sheet ?? undefined,
          linkView: f.linkView ?? d.linkView ?? d.link_view ?? undefined,
          isAuto: f.isAuto ?? d.isAuto ?? d.is_auto ?? undefined,
          multipleLinks: f.multipleLinks ?? d.multipleLinks ?? d.multiple_links ?? undefined,
          linkFilter: f.linkFilter || d.filter || undefined,

          // 引用 (Lookup)
          linkField: f.linkField || d.link_field || d.linkField || undefined,
          lookupField: f.lookupField || d.lookup_field || d.lookupField || undefined,
          aggregation: f.aggregation || d.aggregation || undefined,
          baseType: f.baseType || d.base_type || d.baseType || undefined,
          lookupSheetId: f.lookupSheetId || d.lookup_sheet_id || d.lookupSheetId || undefined,

          // 格式控制 (Date/Time/Number/Currency/Percent/Formula/AutoNumber/CreatedTime/LastModifiedTime)
          numberFormat: f.numberFormat || d.number_format || d.numberFormat || undefined,

          // 公式 (Formula)
          formula: f.formula || d.formula || undefined,
          valueType: f.valueType || d.value_type || d.valueType || undefined,

          // 等级 (Rating)：实测 v7 在 data 中返回 d.max（非 d.max_value）
          maxValue: f.maxValue ?? d.max ?? d.max_value ?? undefined,

          // 唯一性 (MultiLineText / ID / Phone)
          uniqueValue: f.uniqueValue ?? d.unique_value ?? d.uniqueValue ?? undefined,

          // 默认值 (Date / Contact)
          defaultValueType: f.defaultValueType || d.default_value_type || d.defaultValueType || undefined,
          defaultValue: f.defaultValue || d.default_value || d.defaultValue || undefined,

          // 超链接 (Url)
          displayText: f.displayText || d.display_text || d.displayText || undefined,

          // 联系人 (Contact)
          multipleContacts: f.multipleContacts ?? d.multiple_contacts ?? d.multipleContacts ?? undefined,
          noticeNewContact: f.noticeNewContact ?? d.notice_new_contact ?? d.noticeNewContact ?? undefined,

          // 附件 (Attachment)
          onlyUploadByCamera: f.onlyUploadByCamera ?? d.only_upload_by_camera ?? d.onlyUploadByCamera ?? undefined,

          // 地址 (Address)
          addressLevel: f.addressLevel ?? d.address_level ?? d.addressLevel ?? undefined,
          detailedAddress: f.detailedAddress ?? d.detailed_address ?? d.detailedAddress ?? undefined,
          presetAddress: f.presetAddress || d.preset_address || d.presetAddress || undefined,

          // 最后修改者/时间 (LastModifiedBy / LastModifiedTime)
          watchAll: f.watchAll ?? d.watch_all ?? d.watchAll ?? undefined,
          watchedField: f.watchedField || d.watched_field || d.watchedField || undefined,

          // 保留原始 data 对象（兜底）
          data: Object.keys(d).length > 0 ? d : undefined,
        };
      }),
      views: (sheet.views || []).map((v: any) => ({
        id: v.id,
        name: v.name,
        type: v.type,
        filter: v.filter || undefined,
        sort: v.sort || undefined,
        group: v.group || undefined,
        fieldsAttribute: Array.isArray(v.fields_attribute)
          ? v.fields_attribute.map((fa: any) => ({
              field: fa.field,
              hidden: fa.hidden === true,
            }))
          : undefined,
      })),
    }));

    return {
      result: 0,
      detail: { sheets },
    };
  }

  /** 获取所有表 */
  async getTables(): Promise<TableInfo[]> {
    const schema = await this.getSchema();
    return schema.detail.sheets;
  }

  /** 获取指定表的字段列表 */
  async getFields(tableName: string): Promise<FieldInfo[]> {
    const tables = await this.getTables();
    const table = tables.find(t => t.name === tableName);
    if (!table) throw new Error(`表 "${tableName}" 不存在`);
    return table.fields;
  }

  /** 获取指定表的视图列表 */
  async getViews(tableName: string): Promise<ViewInfo[]> {
    const tables = await this.getTables();
    const table = tables.find(t => t.name === tableName);
    if (!table) throw new Error(`表 "${tableName}" 不存在`);
    return table.views;
  }

  /** 获取记录列表（v7 下跟随 page_token 翻页直到取完或达到安全上限） */
  async getRecords(
    sheetId: number,
    options?: { pageSize?: number; viewId?: string; fields?: string[]; maxPages?: number }
  ): Promise<RecordListResponse> {
    if (this.apiVersion === 'v7') {
      return this.getRecordsV7(sheetId, options);
    }
    return this.request<RecordListResponse>('/record/list', {
      sheetId,
      pageSize: options?.pageSize ?? 100,
      viewId: options?.viewId,
      fields: options?.fields,
      showFieldsInfo: true,
    });
  }

  /**
   * v7 记录列表获取 + 响应归一化
   * v7: POST /{file_id}/sheets/{sheet_id}/records
   * v3: POST /{file_id}/core/execute/record/list
   *
   * 跟随 page_token 翻页直到取完（或达到安全上限），返回结构保持
   * RecordListResponse 形状不变（调用方通过 list.detail.records 消费）。
   */
  private async getRecordsV7(
    sheetId: number,
    options?: { pageSize?: number; viewId?: string; fields?: string[]; maxPages?: number }
  ): Promise<RecordListResponse> {
    const baseUrl = V7_API_BASE;
    const url = `${baseUrl}/${this.fileId}/sheets/${sheetId}/records`;
    const pageSize = options?.pageSize ?? 100;
    // maxPages 供调用方限制翻页数：预览场景只需第一页判断 truncated，
    // 传 1 可避免整表拉取白白消耗 WPS 配额；缺省时用全局安全上限。
    const maxPages = options?.maxPages ?? RECORDS_MAX_PAGES;

    const body: Record<string, any> = {
      prefer_id: false,
      show_fields_info: true,
      text_value: 'original',
      page_size: pageSize,
    };
    if (options?.viewId) body.view_id = options.viewId;
    if (options?.fields) body.fields = options.fields;

    const allRecords: RecordInfo[] = [];
    let fieldsSchema: { id: string; name: string; type: string }[] = [];
    let pageToken: string | undefined;
    let pages = 0;

    // 翻页直到 page_token 为空（取完）或达到安全上限。
    // 为什么必须翻页：WPS 每次只回一页，旧实现只取第一页（page_size 100），
    // 记录类判分规则（check_record_count / check_record_exists /
    // check_record_value）对超过 100 行的表会直接误判。
    do {
      pages += 1;
      if (pageToken) body.page_token = pageToken;

      const response = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }, RECORDS_TIMEOUT_MS);

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`API 请求失败 [/records]: ${response.status} ${response.statusText} - ${text}`);
      }

      const raw = await response.json() as any;
      if (raw.code !== undefined && raw.code !== 0) {
        throw new Error(`API 返回错误 [/records]: code=${raw.code}, msg=${raw.msg}`);
      }

      const v7data = raw.data || {};
      // v7 records 的 fields 可能是 JSON 字符串，需解析
      const records: RecordInfo[] = (v7data.records || []).map((r: any) => ({
        id: r.id,
        fields: typeof r.fields === 'string' ? JSON.parse(r.fields) : (r.fields || {}),
      }));
      allRecords.push(...records);

      // fields_schema 每页都会返回，取第一页的即可
      if (fieldsSchema.length === 0 && Array.isArray(v7data.fields_schema)) {
        fieldsSchema = v7data.fields_schema.map((f: any) => ({
          id: f.id,
          name: f.name,
          type: f.type,
        }));
      }

      pageToken = v7data.page_token || undefined;
    } while (pageToken && pages < maxPages && allRecords.length < RECORDS_MAX_TOTAL);

    return {
      result: 0,
      detail: {
        fieldsSchema,
        // 兼容旧返回形状：offset 保留最后一页的 page_token
        //（取完为空串；因安全上限提前停下时保留未消费的 token，可据此判断是否被截断）
        offset: pageToken || '',
        records: allRecords,
      },
    };
  }

  /** 获取指定表的所有记录（可选传 viewId 读取视图筛选/排序后的记录） */
  async getRecordsByTableName(
    tableName: string,
    options?: { pageSize?: number; viewId?: string }
  ): Promise<{ records: RecordInfo[]; fieldsSchema: { id: string; name: string; type: string }[] }> {
    const tables = await this.getTables();
    const table = tables.find(t => t.name === tableName);
    if (!table) throw new Error(`表 "${tableName}" 不存在`);

    const response = await this.getRecords(table.id, options);
    return {
      records: response.detail.records,
      fieldsSchema: response.detail.fieldsSchema,
    };
  }

  /**
   * 获取表单字段配置
   * GET /v7/dbsheet/{file_id}/sheets/{sheet_id}/forms/{view_id}/fields
   * 返回: { form_fields: [{ field_id, title, description, required }] }
   */
  async getFormFields(sheetId: number, viewId: string): Promise<{ field_id: string; title: string; description: string; required: boolean }[]> {
    const dbsheetBaseUrl = 'https://openapi.wps.cn/v7/dbsheet';
    const url = `${dbsheetBaseUrl}/${this.fileId}/sheets/${sheetId}/forms/${viewId}/fields`;

    const response = await fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`API 请求失败 [/forms/${viewId}/fields]: ${response.status} ${response.statusText} - ${text}`);
    }

    const raw = await response.json() as any;
    if (raw.code !== undefined && raw.code !== 0) {
      throw new Error(`API 返回错误 [/forms/${viewId}/fields]: code=${raw.code}, msg=${raw.msg}`);
    }

    const v7data = raw.data || {};
    return v7data.form_fields || [];
  }

  /**
   * 获取 sheet ID 到表名的映射
   */
  async getSheetIdToNameMap(): Promise<Map<number, string>> {
    const tables = await this.getTables();
    const map = new Map<number, string>();
    for (const table of tables) {
      map.set(table.id, table.name);
    }
    return map;
  }

  // ============================================================
  // 写能力（v7 REST 优先；v3 core/execute 网关为 legacy 回退）
  // ============================================================

  /**
   * 删除指定工作表
   * - v7（推荐，Bearer JWT 可写）：POST /v7/coop/dbsheet/{file_id}/sheets/{sheet_id}/delete
   * - v3（legacy core/execute 网关，需 WPS-3 签名可用才有效）
   */
  async deleteSheet(sheetId: number): Promise<void> {
    if (this.apiVersion === 'v3') {
      await this.requestV3('/sheets/delete', { sheetId });
      return;
    }

    const url = `${V7_API_BASE}/${this.fileId}/sheets/${sheetId}/delete`;
    const response = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.accessToken}`,
      },
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`API 请求失败 [sheet/delete]: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = await response.json() as any;
    // v7 响应：{ code: 0 } 成功；code !== 0 视为业务错误（如 Sheet not found）
    if (data.code !== undefined && data.code !== 0) {
      throw new Error(`API 返回错误 [sheet/delete]: code=${data.code}, msg=${data.msg}`);
    }
  }

  /**
   * 重置文件：列出所有 sheet → 逐个删除，得到干净初始态
   * 容错：单个 sheet 删除失败时记录日志继续，不阻断整体重置
   * （WPS 多维表格删除全部工作表后会保留一个默认空表，不影响按表名判分）
   */
  async resetFile(): Promise<{ deletedCount: number; failed: number[] }> {
    const schema = await this.getSchema();
    const sheets = schema.detail.sheets || [];
    let deletedCount = 0;
    const failed: number[] = [];

    for (const sheet of sheets) {
      try {
        await this.deleteSheet(sheet.id);
        deletedCount++;
      } catch (err) {
        console.error(`[resetFile] 删除 sheet ${sheet.id} (${sheet.name}) 失败:`, err);
        failed.push(sheet.id);
      }
    }

    return { deletedCount, failed };
  }

  // ============================================================
  // 底层 HTTP 请求（v7: Bearer JWT / v3: WPS-3 签名）
  // ============================================================

  private async request<T>(action: string, params: Record<string, any>): Promise<T> {
    if (this.apiVersion === 'v7') {
      return this.requestV7<T>(action, params);
    }
    return this.requestV3<T>(action, params);
  }

  /**
   * v7 API — Bearer JWT 鉴权
   *
   * action 映射：
   *   '/schema/query'  → GET  /{file_id}/schema
   *   '/record/list'   → POST /{file_id}/record/list
   */
  private async requestV7<T>(action: string, params: Record<string, any>): Promise<T> {
    const baseUrl = V7_API_BASE;

    // 将内部 action 映射为 v7 RESTful 路径
    const routeMap: Record<string, { method: string; path: string }> = {
      '/schema/query': { method: 'GET',  path: `/${this.fileId}/schema` },
      '/record/list':  { method: 'POST', path: `/${this.fileId}/record/list` },
    };

    const route = routeMap[action] || { method: 'POST', path: `/${this.fileId}${action}` };
    const url = `${baseUrl}${route.path}`;

    const headers: Record<string, string> = {
      'Authorization': `Bearer ${this.accessToken}`,
      'Content-Type': 'application/json',
    };

    const fetchOptions: RequestInit = {
      method: route.method,
      headers,
    };

    if (route.method === 'POST') {
      fetchOptions.body = JSON.stringify(params);
    }

    const response = await fetchWithTimeout(url, fetchOptions);

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`API 请求失败 [${action}]: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = await response.json() as any;

    // v7 响应格式: { code: 0, msg: "", data: {...} }
    if (data.code !== undefined && data.code !== 0) {
      throw new Error(`API 返回错误 [${action}]: code=${data.code}, msg=${data.msg}`);
    }

    return data as T;
  }

  /**
   * v3 API — WPS-3 签名鉴权（兼容旧版）
   */
  private async requestV3<T>(action: string, params: Record<string, any>): Promise<T> {
    const baseUrl = config.kingsoft.apiBaseUrl || V3_API_BASE;
    const url = `${baseUrl}/${this.fileId}/core/execute${action}?access_token=${this.accessToken}`;
    const body = JSON.stringify({ param: params });
    const headers = this.buildV3Headers(body);

    const response = await fetchWithTimeout(url, {
      method: 'POST',
      headers,
      body,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`API 请求失败 [${action}]: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = await response.json() as T & { result?: number };

    if (data.result !== undefined && data.result !== 0) {
      throw new Error(`API 返回错误 [${action}]: result=${data.result}, ${JSON.stringify(data)}`);
    }

    return data;
  }

  /** 构建 WPS-3 签名请求头（仅 v3 使用） */
  private buildV3Headers(body: string): Record<string, string> {
    const date = new Date().toUTCString();
    const contentMd5 = this.md5Hash(body);
    const contentType = 'application/json';

    // WPS-3 签名: Base64(HMAC-SHA1(secret, Content-MD5 + "\n" + Content-Type + "\n" + Date))
    const signString = `${contentMd5}\n${contentType}\n${date}`;
    const signature = this.hmacSha1(signString, this.apiSecret);

    return {
      'Content-Type': contentType,
      'Content-Md5': contentMd5,
      'Date': date,
      'X-Auth': signature,
    };
  }

  /** MD5 哈希（十六进制小写） */
  private md5Hash(str: string): string {
    return crypto.createHash('md5').update(str, 'utf-8').digest('hex');
  }

  /** HMAC-SHA1 → Base64 */
  private hmacSha1(data: string, secret: string): string {
    return crypto.createHmac('sha1', secret).update(data, 'utf-8').digest('base64');
  }
}

// ============================================================
// 工厂方法：从 submission 的 tableSpaceId 解析出 adapter
// ============================================================

/**
 * tableSpaceId 格式约定：
 *   "fileId"                   — 仅文件 ID，accessToken/apiSecret 从 config 回退
 *   "fileId:accessToken"
 *   "fileId:accessToken:apiSecret"
 *   "fileId:accessToken:apiSecret:v3"  （显式指定旧版鉴权）
 *
 * 默认使用 v7 API（Bearer JWT）。
 * 当 accessToken 或 apiSecret 未提供时，回退到 KINGSOFT_API_KEY / KINGSOFT_API_SECRET 环境变量。
 * 如果最终仍无有效凭证，返回 null。
 */
export function createAdapterFromSpaceId(tableSpaceId: string | null | undefined): KingsoftAdapter | null {
  if (!tableSpaceId) return null;

  const parts = tableSpaceId.split(':');
  // 纯 fileId（不含冒号）：回退使用环境变量中的凭证
  if (parts.length === 1) {
    const fileId = parts[0];
    if (!fileId) return null;
    const accessToken = config.kingsoft.apiKey;
    if (!accessToken) return null;
    return new KingsoftAdapter(fileId, accessToken, config.kingsoft.apiSecret, 'v7');
  }

  if (parts.length < 2) return null;

  // accessToken 单独取出来是因为下面要回退到环境变量（需要 let），
  // 其余三段都是只读，声明成 const 免得读者以为它们会被改
  const [fileId, storedAccessToken, apiSecret, version] = parts;
  let accessToken = storedAccessToken;
  if (!fileId) return null;

  // accessToken 为空时回退到环境变量
  if (!accessToken) {
    accessToken = config.kingsoft.apiKey;
  }
  if (!accessToken) return null;

  // apiSecret 为空时回退到环境变量
  const finalApiSecret = apiSecret || config.kingsoft.apiSecret;

  const apiVersion = (version === 'v3' ? 'v3' : 'v7') as 'v3' | 'v7';
  return new KingsoftAdapter(fileId, accessToken, finalApiSecret, apiVersion);
}
