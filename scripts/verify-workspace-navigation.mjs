/** 导航与身份显示的离线回归；只使用内存样例，不连接数据库或上游。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const ts = require("typescript");
// 本仓没有前端测试编译器，使用现有 TypeScript 编译器加载真实导航代码。
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const result = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
    });
    module._compile(result.outputText, filename);
  };
}
const { navigationFor } = require("./src/config/routes.ts");
const { identityLabel } = require("./src/lib/identity.ts");
const { openedTypes, isDomainOpened } = require("./src/lib/provider-categories.tsx");

function account(identity, extra = {}) {
  return {
    userId: "navigation-fixture", username: "fixture", displayName: "导航测试",
    javaRole: "user", roles: [identity], identities: [identity], currentIdentity: identity,
    enterprise: { subjectType: "COMPANY" }, providerApps: [], staffProfile: null, staffOf: [], qualified: {},
    ...extra,
  };
}
function leaves(route) {
  return route.routes ? route.routes.flatMap(leaves) : [route];
}
const paths = (me) => leaves(navigationFor(me)).map((route) => route.path);
const domains = (me) => leaves(navigationFor(me)).filter((route) => route.domain).map((route) => route.domain);
/** 管理设置里的 /staff 菜单项：服务商看「职员/代理人管理」，职员与个人看「申请加入服务商」。 */
const joinItem = (me) =>
  navigationFor(me).routes.find((route) => route.name === "管理设置")?.routes.find((route) => route.path === "/staff");

test("驾驶舱独立置顶，分组为工作台/业务服务/商业圈/模型服务/管理设置，驾驶舱入口只出现一次", () => {
  for (const identity of ["ENTERPRISE_USER", "SERVICE_PROVIDER", "PROVIDER_STAFF"]) {
    const me = account(identity);
    const nav = navigationFor(me);
    assert.equal(nav.routes[0].path, "/dashboard");
    assert.equal(nav.routes[0].name, "驾驶舱");
    assert.deepEqual(nav.routes.filter((route) => route.type === "group").map((route) => route.name),
      ["工作台", "业务服务", "商业圈", "模型服务", "管理设置"]);
    assert.equal(paths(me).filter((path) => path === "/dashboard").length, 1);
    const workspace = nav.routes.find((route) => route.name === "工作台");
    // 「内容创作」是工作台下的板块（可展开子菜单）：原来平铺的同名菜单改名「内容创作工具」并收进板块，路径不变
    const contentBoard = workspace.routes.find((route) => route.name === "内容创作");
    assert.equal(contentBoard.type, "group");
    assert.equal(contentBoard.path, undefined);
    assert.deepEqual(
      contentBoard.routes.map((route) => [route.path, route.name]),
      [["/content", "内容创作工具"], ["/content/canvas", "AI 画布"], ["/community", "创意社区"], ["/content/video-templates", "视频模版"]],
    );
    assert.ok(!workspace.routes.some((route) => route.path === "/content"), "/content 不能再平铺在工作台下");
    assert.ok(!workspace.routes.some((route) => route.path === "/community"), "/community 不能平铺在工作台下");
    // 展开板块后的叶节点顺序：BotBuddy 主机 / AWBot 手机 / WorkBuddy 企业云 已合并成单条「Agent-Bot」菜单（页内四页签）；企业经营工具与智能硬件收进工作台
    assert.deepEqual(leaves(workspace).map((route) => route.path),
      ["/tasks", "/agent", "/agent-bot", "/rpa", "/kb", "/mail", "/data-table", "/content", "/content/canvas", "/community", "/content/video-templates", "/marketing-tools", "/site-builder", "/insight", "/assets", "/crm", "/bi", "/oa", "/okr", "/service-desk", "/hrm", "/project", "/erp", "/app-center", "/hardware"]);
    assert.deepEqual(leaves(workspace).map((route) => route.name),
      ["我的任务", "Agent", "Agent-Bot", "RPA自动化", "知识库", "AI邮箱服务", "多维表格", "内容创作工具", "AI 画布", "创意社区", "视频模版", "营销工具", "建站管理", "智慧分析", "数字资产管理", "CRM", "BI智能分析", "OA", "OKR计划", "AI客服", "HR工作台", "项目管理", "进销存", "应用中心", "智能硬件"]);
    // 企业经营工具：工作台下的子分组，8 个经营工具按用户点名顺序排列
    const ops = workspace.routes.find((route) => route.name === "企业经营工具");
    assert.equal(ops.type, "group");
    assert.deepEqual(ops.routes.map((route) => route.path),
      ["/crm", "/bi", "/oa", "/okr", "/service-desk", "/hrm", "/project", "/erp"]);
    // 商业圈：专题大厅 + 商业社交
    assert.deepEqual(nav.routes.find((route) => route.name === "商业圈").routes.map((route) => [route.path, route.name]),
      [["/question-hall", "专题大厅"], ["/ai-social", "商业社交"]]);
    // 三个旧菜单地址不再出现在导航里（页面只做跳转）
    assert.ok(!paths(me).some((path) => ["/workbuddy", "/bot/hosts", "/bot/awbots"].includes(path)));
    assert.deepEqual(nav.routes.find((route) => route.name === "管理设置").routes.map((route) => route.path),
      ["/identity", ...(identity === "ENTERPRISE_USER" ? [] : ["/staff"]), "/contracts", "/my-packages", "/points", "/invite", "/account/team", "/developer/mechanisms"]);
    // 「模型服务」只剩站内入口
    assert.deepEqual(nav.routes.find((route) => route.name === "模型服务").routes.map((route) => route.path),
      ["/developer/keys", "/model-plaza", "/model-settings", "/developer/api-mcp-skill"]);
    const hardware = workspace.routes.find((route) => route.name === "智能硬件");
    assert.equal(hardware.path, "/hardware");
    assert.equal(hardware.type, undefined);
    assert.ok(!nav.routes.some((route) => route.name === "智能硬件"), "智能硬件不再单列一级分组");
    assert(!paths(me).some((path) => path.startsWith("/admin")));
  }
});

test("企业与个人显示同一十一个业务类目；个人菜单只把职员入口换成申请加入服务商", () => {
  assert.equal(domains(account("ENTERPRISE_USER")).length, 11);
  const personal = account("ENTERPRISE_USER", { enterprise: { subjectType: "PERSONAL" } });
  // 个人主体放开浏览：财税/出海照常进菜单，四类办理动作在页面内锁
  assert.equal(domains(personal).length, 11);
  assert(paths(personal).includes("/tax"));
  assert(paths(personal).includes("/overseas"));
  assert.equal(joinItem(personal)?.name, "申请加入服务商");
});

test("服务商只显示审核通过的类目，营销和资产也参与筛选；团队入口只对服务商显示", () => {
  const provider = account("SERVICE_PROVIDER", { providerApps: [
    { providerType: "TAX_FINANCE", status: "APPROVED" },
    { providerType: "MARKETING", status: "PENDING" },
    { providerType: "ASSET_TRADE", status: "REJECTED" },
  ] });
  assert.deepEqual(domains(provider), ["tax"]);
  assert(paths(provider).includes("/staff"));
  assert.equal(joinItem(provider)?.name, "职员/代理人管理");
  const micro = account("SERVICE_PROVIDER", { providerApps: [{ providerType: "MICRO", status: "APPROVED" }] });
  assert.deepEqual(domains(micro).sort(), ["logistics", "supply"]);
});

test("职员菜单按本人类目和有效绑定筛选，与首页待办一致", () => {
  const staff = account("PROVIDER_STAFF", {
    staffProfile: { categories: ["LEGAL_SERVICE"] },
    staffOf: [
      { status: "ACTIVE", roles: ["财税专员", "内容营销专员"] },
      { status: "INACTIVE", roles: ["供销专员"] },
    ],
  });
  assert.deepEqual(domains(staff).sort(), ["legal", "marketing", "tax"]);
  assert.equal(joinItem(staff)?.name, "申请加入服务商");
  assert(navigationFor(staff).routes.some((route) => route.name === "业务服务"));
  const opened = openedTypes(staff, staff.currentIdentity);
  for (const domain of ["tax", "marketing", "legal", "supply", "asset", "overseas"]) {
    assert.equal(domains(staff).includes(domain), isDomainOpened(opened, domain));
  }
});

test("同一多身份账号按当前身份选择菜单，切回时恢复，不污染共享配置", () => {
  const dual = account("ENTERPRISE_USER", {
    identities: ["ENTERPRISE_USER", "SERVICE_PROVIDER", "PROVIDER_STAFF"],
    providerApps: [{ providerType: "SUPPLY_NETWORK", status: "APPROVED" }],
    staffProfile: { categories: ["IP_SERVICE"] },
  });
  assert.equal(domains(dual).length, 11);
  assert.deepEqual(domains({ ...dual, currentIdentity: "SERVICE_PROVIDER" }), ["supply"]);
  assert.deepEqual(domains({ ...dual, currentIdentity: "PROVIDER_STAFF" }), ["ip"]);
  assert.equal(domains(dual).length, 11);
});

test("平台身份使用管理菜单；管理员切换业务身份后保留全部业务访问例外", () => {
  const admin = account("PLATFORM_ADMIN", {
    identities: ["ENTERPRISE_USER", "SERVICE_PROVIDER", "PROVIDER_STAFF", "PLATFORM_ADMIN"],
    enterprise: { subjectType: "PERSONAL" },
  });
  assert.equal(navigationFor(admin).routes[0].path, "/dashboard");
  // 平台管理员侧栏不带「管理设置」分组（个人账户视角入口，管理员的账户级操作都在 /admin 内完成）
  assert.deepEqual(navigationFor(admin).routes.slice(1).map((route) => route.name),
    ["用户与服务商", "业务运营监管", "计费与商品", "能力与安全", "系统与内容", "模型服务"]);
  // 平台数据总览已并入高管驾驶舱：侧栏不再保留独立的「总览」板块与 /admin/overview 入口
  assert(!paths(admin).includes("/admin/overview"));
  assert.equal(navigationFor(admin).routes.find((route) => route.name === "管理设置"), undefined);
  assert(!paths(admin).includes("/identity"));
  assert(paths(admin).includes("/admin/provider-applications"));
  assert(!paths(admin).includes("/contracts"));
  assert.equal(domains(admin).length, 0);
  for (const identity of ["ENTERPRISE_USER", "SERVICE_PROVIDER", "PROVIDER_STAFF"]) {
    const business = { ...admin, currentIdentity: identity };
    assert.equal(domains(business).length, 11);
    assert(!paths(business).some((path) => path.startsWith("/admin")));
  }
});

test("空会话不假定企业身份；未开通类目不留下空导航组", () => {
  assert.deepEqual(navigationFor(null).routes, []);
  for (const identity of ["SERVICE_PROVIDER", "PROVIDER_STAFF"]) {
    assert(!navigationFor(account(identity)).routes.some((route) => route.type === "group" && !route.routes.length));
  }
});

test("身份名称覆盖四个角色及三种主体，共用显示不回退到企业用户", () => {
  assert.equal(identityLabel("PLATFORM_ADMIN"), "平台管理员");
  assert.equal(identityLabel("SERVICE_PROVIDER"), "服务商");
  assert.equal(identityLabel("PROVIDER_STAFF"), "职员 / 代理人");
  assert.equal(identityLabel("ENTERPRISE_USER", "PERSONAL"), "个人用户");
  assert.equal(identityLabel("ENTERPRISE_USER", "INDIVIDUAL"), "个体工商户用户");
  assert.equal(identityLabel("ENTERPRISE_USER", "COMPANY"), "企业用户");
  assert.equal(identityLabel(undefined), "身份确认中");
});
