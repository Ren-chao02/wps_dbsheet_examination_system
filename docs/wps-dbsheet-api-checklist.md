# WPS 多维表格「可取数」接口清单（出题用）

> 依据 WPS 开放平台官方文档整理，并结合本项目 `kingsoft-adapter.ts` 实测验证。
> 用途：列出所有**能获取信息**的接口，用于生成/判分考试题目。
> 参考文档：[官方 api-info](https://open.wps.cn/previous/docs/dbSheet/api-info) · [本项目 API 参考](./kingsoft-api-reference.md)

---

## 目录

1. [鉴权与前提](#1-鉴权与前提)
2. [核心读取接口（v7，已在系统落地）](#2-核心读取接口v7已在系统落地)
3. [读取接口（v3 通道，legacy 回退）](#3-读取接口v3-通道legacy-回退)
4. [Schema 可获取的信息明细](#4-schema-可获取的信息明细)
5. [接口 → 题目类型映射总表](#5-接口--题目类型映射总表)
6. [出题示例](#6-出题示例)
7. [限制与注意事项](#7-限制与注意事项)

---

## 1. 鉴权与前提

| 项 | 说明 |
|----|------|
| API 域名 | `https://openapi.wps.cn` |
| 鉴权方式（v7，推荐） | `Authorization: Bearer {access_token}`（OAuth2 用户令牌） |
| 鉴权方式（v3，legacy） | WPS-3 签名（`Content-Md5` + `Date` + `X-Auth` 头） |
| OAuth scope | `kso.dbsheet.read`（只读）/ `kso.dbsheet.readwrite`（读写） |
| Token 有效期 | 2 小时，需刷新（系统已实现自动刷新 + 写回数据库） |
| 网络要求 | 服务器必须能出公网访问 `openapi.wps.cn` |

---

## 2. 核心读取接口（v7，已在系统落地）

> 代码位置：[kingsoft-adapter.ts](../packages/server/src/engine/adapters/kingsoft-adapter.ts)

### 2.1 获取表结构 Schema ⭐ 核心接口

一次调用获取学生表格的**完整结构**：所有表、所有字段（含配置）、所有视图（含筛选/排序/分组/隐藏列）。

| 项 | 值 |
|----|----|
| 路径 | `GET /v7/coop/dbsheet/{file_id}/schema` |
| 方法 | GET |
| 鉴权 | Bearer access_token |
| 适配器方法 | `getSchema()` |
| 响应格式 | `{ code: 0, msg: "", data: { sheets: [...] } }` |

**响应结构（data.sheets[]）**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | integer | 数据表 ID（调记录接口时要用） |
| `name` | string | 数据表名称 |
| `primaryFieldId` | string | 主字段 ID（第一列） |
| `fields[]` | array | 字段列表，详见 [§4.2](#42-字段信息-fields) |
| `views[]` | array | 视图列表，详见 [§4.3](#43-视图信息-views) |

---

### 2.2 列举记录 Records

| 项 | 值 |
|----|----|
| 路径 | `POST /v7/coop/dbsheet/{file_id}/sheets/{sheet_id}/records` |
| 方法 | POST |
| 鉴权 | Bearer access_token |
| 适配器方法 | `getRecords(sheetId, options)` |

**请求体参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `page_size` | integer | 否 | 每页条数，默认 100 |
| `page_token` | string | 否 | 翻页令牌，取上页响应中的 `page_token` |
| `view_id` | string | 否 | **指定视图后返回的是该视图筛选后的记录**（做视图筛选题的关键） |
| `fields` | string[] | 否 | 只返回指定字段，缺省返回全部 |
| `prefer_id` | boolean | 否 | 字段用 ID 还是名称标识（系统固定传 false） |
| `show_fields_info` | boolean | 否 | 是否附带 fields_schema（系统固定传 true） |
| `text_value` | string | 否 | 系统传 `original`（取原始文本值） |

**响应结构（data）**：

| 字段 | 说明 |
|------|------|
| `records[]` | `{ id, fields: { 字段ID/名: 值 } }`（v7 的 fields 可能是 JSON 字符串，需解析） |
| `fields_schema[]` | `{ id, name, type }` 字段清单 |
| `page_token` | 非空表示还有下一页 |

系统已实现自动翻页，上限：`WPS_RECORDS_MAX_PAGES`（默认 20 页）× `WPS_RECORDS_MAX_TOTAL`（默认 5000 条）。

---

### 2.3 获取表单字段配置 Form Fields

| 项 | 值 |
|----|----|
| 路径 | `GET /v7/dbsheet/{file_id}/sheets/{sheet_id}/forms/{view_id}/fields` |
| 方法 | GET（注意：域名是 `/v7/dbsheet`，不是 `/v7/coop/dbsheet`） |
| 鉴权 | Bearer access_token |
| 适配器方法 | `getFormFields(sheetId, viewId)` |

**响应结构（data.form_fields[]）**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `field_id` | string | 字段 ID |
| `title` | string | 表单中显示的标题 |
| `description` | string | 字段描述/填写说明 |
| `required` | boolean | 是否必填 |

---

## 3. 读取接口（v3 通道，legacy 回退）

> 路径前缀：`https://openapi.wps.cn/kopen/office/file/{file_id}/core/execute/...`，全部为 POST，需 WPS-3 签名 + `access_token` 查询参数。
> 系统仅在显式指定 `apiVersion: 'v3'` 时走此通道。

| # | 接口 | 路径 | 能获取的信息 | 对应 v7 等价 |
|---|------|------|--------------|--------------|
| 4 | 获取 schema | `POST /schema/query` | 同 v7 Schema | `GET /schema` |
| 5 | 记录列表 | `POST /record/list` | 记录列表，参数：`sheetId`、`pageSize`、`viewId`、`maxRecords`、`fields`、`offset`（offset 翻页）、`showFieldsInfo` | `POST .../records` |
| 6 | 记录检索（单条） | `POST /record/retrieve` | 按 `recordId` 取单条记录完整字段值 | v7 无单独接口（从列表过滤） |

请求体统一包裹在 `{ "param": { ... } }` 中；响应为 `{ result: 0, detail: {...} }`，`result=0` 表示成功。

官方文档中其余接口（record/fields/sheet/view 的 create、update、delete，上传附件）均为**写操作**，不用于取数出题，此处不列。

---

## 4. Schema 可获取的信息明细

### 4.1 视图类型（6 种）

| type 值 | 视图类型 |
|---------|----------|
| `Grid` | 表格视图 |
| `Kanban` | 看板视图 |
| `Gallery` | 画册视图 |
| `Form` | 表单视图 |
| `Gantt` | 甘特视图 |
| `Query` | 查询视图 |

### 4.2 字段信息 fields[]

顶层只有 `id / name / type / data`，**字段配置全部嵌在 `data` 里**（适配器已做归一化展平）：

| 配置项 | 适用字段类型 | 出题点 |
|--------|--------------|--------|
| `required` | 全部 | 是否设为必填 |
| `items[]` | SingleSelect / MultipleSelect | 选项名称、数量、颜色 |
| `formula` / `valueType` | Formula | 公式表达式、返回类型 |
| `numberFormat` | Date / Time / Number / Currency / Percent 等 | 格式（如 `yyyy/mm/dd`） |
| `maxValue` | Rating | 评分上限（1-5） |
| `uniqueValue` | MultiLineText / ID / Phone | 是否唯一 |
| `defaultValueType` / `defaultValue` | Date / Contact | 默认值 |
| `linkSheet` / `multipleLinks` / `linkFilter` | Link | 关联哪张表、是否多选 |
| `linkField` / `lookupField` / `aggregation` | Lookup | 引用字段、统计方式 |
| `multipleContacts` / `noticeNewContact` | Contact | 联系人配置 |
| `addressLevel` / `detailedAddress` / `presetAddress` | Address | 地址层级/详细地址 |
| `watchAll` / `watchedField` | LastModifiedBy / LastModifiedTime | 监听范围 |

字段类型全集（27 种）：`SingleLineText` `MultiLineText` `Number` `Currency` `Percent` `Date` `Time` `Checkbox` `Complete` `Rating` `ID` `Phone` `Email` `Url` `SingleSelect` `MultipleSelect` `Attachment` `Link` `Contact` `Note` `Address` `Cascade` `AutoNumber` `CreatedBy` `CreatedTime` `LastModifiedBy` `LastModifiedTime` `Formula` `Lookup`

### 4.3 视图信息 views[]

| 属性 | 说明 | 出题点 |
|------|------|--------|
| `name` / `type` | 视图名称与类型 | 创建指定名称/类型的视图 |
| `filter` | 筛选条件（mode + criteria：字段/运算符/值） | "筛选出 状态=已完成 的记录" |
| `sort` | 排序条件（字段 + 升/降序） | "按分数降序排序" |
| `group` | 分组条件 | "看板按部门分组" |
| `fields_attribute[]` | 各字段在该视图的显示/隐藏（`{field, hidden}`） | "在视图中隐藏 XX 列" |

筛选运算符：`Equals` `NotEquals` `Contains` `NotContains` `Greater` `GreaterOrEqual` `Less` `LessOrEqual` `IsEmpty` `IsNotEmpty`

---

## 5. 接口 → 题目类型映射总表

| # | 题目类别 | 判分所需信息 | 来源接口 | 对应规则 action |
|---|----------|--------------|----------|-----------------|
| 1 | 表格题：新建/重命名/删除表 | 表名、表数量 | Schema | `check_table_exists` `check_table_name` `check_table_count` |
| 2 | 字段题：添加指定类型字段 | 字段名 + type | Schema | `check_field` |
| 3 | 字段题：字段数量 | fields.length | Schema | `check_field_count` |
| 4 | 字段题：必填设置 | required | Schema | `check_field_required` |
| 5 | 字段题：选项设置 | items[] | Schema | `check_field_options` |
| 6 | 字段题：公式字段 | formula | Schema | `check_field_formula` |
| 7 | 字段题：关联/引用 | linkSheet / lookupField / aggregation | Schema | `check_linked_record` |
| 8 | 字段题：格式/上限/唯一/默认值 | numberFormat / maxValue / uniqueValue / defaultValue | Schema | `check_field_*` |
| 9 | 视图题：创建视图 | 视图 name + type | Schema | `check_view_exists` `check_view_type` |
| 10 | 视图题：筛选/排序/分组 | filter / sort / group | Schema | `check_view_filter` `check_view_sort` `check_view_group` |
| 11 | 视图题：隐藏字段 | fields_attribute[].hidden | Schema | — |
| 12 | 表单题：表单字段 | form_fields[]（title/description/required） | Form Fields | `check_form_fields` `check_form_settings` |
| 13 | 记录题：录入记录 | 记录值、记录数 | Records | `check_record_exists` `check_record_value` `check_record_count` |
| 14 | 记录题：视图筛选生效 | 带 `view_id` 调 Records，对比筛选前后条数 | Records | 规则引擎组合 |

---

## 6. 出题示例

### 示例 A：结构题（一次 Schema 调用判完）

> **题目**：新建一张名为「图书管理」的数据表，包含：书名（单行文本，必填）、价格（数字，格式保留 2 位小数）、类别（单选，选项：科技/文学/教育）、库存（数字）；再创建一个看板视图「按类别」并按类别分组。
>
> **判分**：调 `GET /v7/coop/dbsheet/{file_id}/schema`，校验表名、字段名/类型/required/numberFormat/items、视图 type=Kanban 且 group 配置匹配。

### 示例 B：记录题（Schema + Records 两步）

> **题目**：在「图书管理」表中录入 10 条图书记录，并将《三体》的价格改为 45.5。
>
> **判分**：Schema 拿到 sheetId → `POST .../records` 自动翻页 → 校验 `records.length >= 10`、存在书名=三体且价格=45.5 的记录。

### 示例 C：视图筛选题（Schema + Records 带 view_id）

> **题目**：创建查询视图「科技类」，筛选出类别=科技 的记录。
>
> **判分**：Schema 校验视图 filter 配置 → 用该 viewId 调 Records，校验返回记录全部满足类别=科技，且条数等于全表中科技类条数。

### 示例 D：表单题（Schema + Form Fields）

> **题目**：创建表单视图「借书登记」，仅保留姓名和书名两个字段，姓名设为必填并添加描述"请输入真实姓名"。
>
> **判分**：Schema 校验存在 Form 视图 → `GET .../forms/{view_id}/fields` 校验字段数量、required、description。

---

## 7. 限制与注意事项

| 项 | 说明 |
|----|------|
| 记录翻页上限 | 默认 20 页 × 100 条 = 2000 条，总量上限 5000 条（`WPS_RECORDS_MAX_PAGES` / `WPS_RECORDS_MAX_TOTAL` 可调）。**出题时记录规模不要超过此上限** |
| Token 过期 | access_token 有效期 2 小时；`invalid_grant` 是终态，只能重新授权（refresh_token 一次性轮换，禁止多来源并发刷新） |
| 超时保护 | 所有 WPS 请求统一 10s 超时（记录接口 15s），适配器内已封装 |
| 频率限制 | 判分 Worker 并发 3；遇 429 需指数退避 |
| 视图筛选数据 | `view_id` 只影响 Records 返回内容；视图的筛选/排序/分组**配置本身**从 Schema 的 `views[].filter/sort/group` 读取 |
| 字段配置位置 | v7 响应中字段配置嵌在 `data` 子对象（如 `d.formula`、`d.number_format`），适配器已归一化，直接用 `FieldInfo` 即可 |
| 常见错误码 | 401 → token 过期需刷新；404 → file_id 无效；429 → 限流 |
