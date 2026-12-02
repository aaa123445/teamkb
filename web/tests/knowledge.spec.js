import { test, expect } from "@playwright/test";
import { selectOption } from "./select-helper";
const categories = [
  {
    id: "technology",
    name: "技术开发",
    path: "技术开发",
    documents: 0,
    total_documents: 1,
  },
  {
    id: "backend",
    parent_id: "technology",
    name: "后端",
    path: "技术开发 / 后端",
    documents: 1,
  },
  { id: "uncategorized", name: "待分类", path: "待分类", documents: 0 },
];
test("分类浏览、草稿提交、审核与版本入口", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() =>
    localStorage.setItem("v8wb_key", "test-admin"),
  );
  let contribution = null,
    published = false;
  const doc = {
    id: "kb:test",
    title: "连接池连接泄漏解决方案",
    content:
      "## 解决步骤\n\n使用事务作用域处理异常回滚并归还连接，并发验证连接数量恢复基线。",
    category_id: "backend",
    knowledge_version: 1,
    tags: ["数据库"],
    source: "agent",
    total_chars: 100,
    truncated: false,
  };
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname.replace("/api/v1", ""),
      method = route.request().method();
    let data = {};
    if (path === "/auth/me")
      return route.fulfill({ status: 401, json: { message: "登录" } });
    if (path === "/stats")
      data = { documents: 1, by_domain: {}, by_source: {} };
    if (path === "/categories") data = { categories };
    if (path === "/library")
      data = {
        documents: published
          ? [
              {
                ...doc,
                summary: "经过实际验证的连接池修复方案",
                updated_at: 1700000000,
              },
            ]
          : [],
        total: published ? 1 : 0,
      };
    if (path === "/contributions" && method === "GET")
      data = {
        items: contribution ? [contribution] : [],
        total: contribution ? 1 : 0,
      };
    if (
      (path === "/contributions" && method === "POST") ||
      (path === "/contributions/con-test" && method === "PUT")
    ) {
      const body = route.request().postDataJSON();
      contribution = {
        ...body,
        id: "con-test",
        payload: body,
        status:
          url.searchParams.get("submit") === "false" ? "draft" : "pending",
        updated_at: 1700000000,
        events: [],
        similar: [],
        quality: { eligible: false },
      };
      data = contribution;
    }
    if (path === "/contributions/con-test" && method === "GET")
      data = contribution;
    if (path === "/contributions/con-test/review") {
      published = true;
      contribution = {
        ...contribution,
        status: "published",
        published_doc_id: doc.id,
      };
      data = contribution;
    }
    if (path === "/read") data = doc;
    if (path === "/versions/kb%3Atest" || path === "/versions/kb:test")
      data = {
        versions: [{ version: 1, actor: "test-admin", created_at: 1700000000 }],
      };
    if (path.endsWith("/1")) data = { ...doc, version: 1, actor: "test-admin" };
    await route.fulfill({ json: data });
  });
  await page.goto("/#/contribute");
  await page.getByRole("textbox", { name: "知识标题" }).fill(doc.title);
  await selectOption(page, page.getByLabel("知识分类"), "backend");
  await page.locator("#knowledge-content").fill(doc.content);
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(page.locator(".success-banner")).toContainText("草稿已保存");
  await expect(
    page.locator(".contribute-editor-toolbar [role=alert]"),
  ).toHaveCount(0);
  await page
    .locator(".success-banner")
    .getByRole("link", { name: "查看 →" })
    .click();
  await page.locator(".kb-contribution").click();
  await page.getByRole("link", { name: "继续编辑" }).click();
  await expect(page).toHaveURL(/edit=con-test/);
  await page.getByRole("button", { name: "提交审核", exact: true }).click();
  await expect(page.locator(".success-banner")).toContainText("已提交审核");
  await expect(
    page.locator(".contribute-editor-toolbar [role=alert]"),
  ).toHaveCount(0);
  await expect(page.locator(".save-status")).toHaveText("已保存");
  await page
    .locator(".success-banner")
    .getByRole("link", { name: "查看 →" })
    .click();
  await expect(page.locator(".kb-contribution")).toContainText("待审核");
  await page.locator(".kb-contribution").click();
  await expect(page.locator(".kb-review-detail")).toContainText(
    "使用事务作用域",
  );
  await page.goto("/#/review");
  await page.locator(".kb-contribution").click();
  await page.getByRole("button", { name: "审核意见" }).click();
  await page.getByLabel("审核意见").fill("已核实验证结果");
  await page.getByRole("button", { name: "审核并发布", exact: true }).click();
  await expect(page.locator(".kb-review-detail")).toContainText("已发布");
  await page.goto("/#/library");
  await page
    .locator(".kb-taxonomy")
    .getByRole("button", { name: /后端/ })
    .click();
  await expect(page.locator(".kb-card")).toContainText(doc.title);
  await page.locator(".kb-card h3 a").click();
  await page.getByRole("button", { name: /版本历史/ }).click();
  await page.getByRole("button", { name: /v1 ·/ }).click();
  await expect(page.locator(".version-drawer")).toContainText("test-admin");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("批量发布逐条处理、保留失败项并提供顶部审核操作", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 390 : 952, height: 720 });
  await page.addInitScript(() =>
    localStorage.setItem("v8wb_key", "test-admin"),
  );
  const contributions = ["a", "b"].map((id) => ({
    id: `con-${id}`,
    title: `待审核知识 ${id.toUpperCase()}`,
    content: "已经验证的解决方案正文。\n\n".repeat(40),
    status: "pending",
    source: "manual",
    updated_at: 1700000000,
    similar: [],
    payload: {},
    events: [],
    quality: { eligible: true },
  }));
  const published = new Set();
  const attempts = new Map();
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/auth/me")
      return route.fulfill({ status: 401, json: { message: "登录" } });
    if (path === "/stats")
      return route.fulfill({ json: { documents: 0, by_domain: {} } });
    if (path === "/contributions" && route.request().method() === "GET") {
      const items = contributions.filter((item) => !published.has(item.id));
      return route.fulfill({ json: { items, total: items.length } });
    }
    const action = path.match(/^\/contributions\/(con-[ab])\/review$/);
    if (action) {
      const id = action[1];
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
      if (id === "con-b" && attempts.get(id) === 1)
        return route.fulfill({
          status: 409,
          json: { message: "目标文档已变更，请重新提交更新建议" },
        });
      const item = contributions.find((entry) => entry.id === id);
      published.add(id);
      return route.fulfill({
        json: { ...item, status: "published", published_doc_id: `kb:${id}` },
      });
    }
    const item = contributions.find(
      ({ id }) => path === "/contributions/" + id,
    );
    return route.fulfill({ json: item ?? {} });
  });

  await page.goto("/#/review");
  await expect(
    page.getByRole("checkbox", { name: "全选本页待审核" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /待审核知识 A/ }).click();
  const detail = page.getByRole("article", { name: "贡献详情" });
  const actions = page.getByRole("group", { name: "贡献详情工具栏" });
  await expect(
    detail.getByRole("heading", { name: "待审核知识 A" }),
  ).toBeVisible();
  await detail.evaluate((element) => {
    element.scrollTop = 500;
  });
  expect(await detail.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    0,
  );
  await expect(
    actions.getByRole("button", { name: "审核并发布" }),
  ).toBeInViewport();
  await actions.getByRole("button", { name: "返回列表" }).click();
  await page.getByRole("checkbox", { name: "选择 待审核知识 A" }).check();
  await expect(
    page.getByRole("checkbox", { name: "全选本页待审核" }),
  ).toHaveJSProperty("indeterminate", true);
  await page.getByRole("checkbox", { name: "全选本页待审核" }).check();
  await expect(page.locator(".contribution-batch-actions")).toContainText(
    "已选 2 条",
  );
  await page.getByRole("button", { name: "批量审核并发布" }).click();
  const confirmation = page.getByRole("dialog", { name: "批量审核并发布？" });
  await confirmation.getByRole("button", { name: "取消" }).click();
  expect(attempts.size).toBe(0);
  await page.getByRole("button", { name: "批量审核并发布" }).click();
  await confirmation.getByRole("button", { name: "确认发布" }).click();
  const result = page.locator(".contribution-batch-result");
  await expect(result.getByRole("status")).toContainText(
    "已发布 1 条，1 条未确认发布",
  );
  await page.getByText("查看未确认原因").click();
  await expect(result).toContainText("目标文档已变更");
  await expect(
    page.getByRole("checkbox", { name: "选择 待审核知识 B" }),
  ).toBeChecked();
  await expect(page.locator(".contribution-batch-actions")).toContainText(
    "已选 1 条",
  );
  await page.getByRole("button", { name: "批量审核并发布" }).click();
  await confirmation.getByRole("button", { name: "确认发布" }).click();
  await expect(result.getByRole("status")).toContainText(
    "已发布 1 条，0 条未确认发布",
  );
  expect(attempts.get("con-a")).toBe(1);
  expect(attempts.get("con-b")).toBe(2);
});

test("长贡献列表与详情在各自区域滚动", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 390 : 952, height: 828 });
  await page.addInitScript(() =>
    localStorage.setItem("v8wb_key", "test-admin"),
  );
  const contributions = Array.from({ length: 20 }, (_, index) => ({
    id: `con-${index}`,
    title: `测试贡献 ${index}`,
    status: "draft",
    summary: "这是用于检查列表高度的一段较长摘要。".repeat(12),
    updated_at: 1700000000,
  }));
  let failDetail = false;
  const detailRequests = new Map();
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/auth/me"))
      return route.fulfill({ status: 401, json: { message: "登录" } });
    if (path.endsWith("/contributions"))
      return route.fulfill({ json: { items: contributions, total: 21 } });
    const contribution = contributions.find(({ id }) =>
      path.endsWith(`/${id}`),
    );
    if (contribution) {
      detailRequests.set(
        contribution.id,
        (detailRequests.get(contribution.id) ?? 0) + 1,
      );
    }
    if (contribution && failDetail)
      return route.fulfill({ status: 500, json: { detail: "加载详情失败" } });
    return route.fulfill({
      json: contribution
        ? {
            ...contribution,
            content: "## 完整正文\n\n" + "验证贡献详情滚动。\n\n".repeat(90),
            payload: {},
            similar: [],
            events: [],
          }
        : {},
    });
  });
  await page.goto("/#/contributions");
  const list = page.getByRole("region", { name: "贡献列表" });
  const detail = page.getByRole("article", { name: "贡献详情" });
  const header = page.locator(".topbar");
  const toolbar = page.locator(".contribution-toolbar");
  const title = header.locator(".workspace-title");
  await expect(page.locator(".breadcrumb")).toHaveCount(0);

  const first = list.getByRole("button", { name: /测试贡献 0\b/ });
  const last = list.getByRole("button", { name: /测试贡献 19\b/ });
  await expect(first).toBeVisible();
  await expect(header.getByRole("heading", { name: "我的贡献" })).toBeVisible();
  await expect(
    page.locator("main").getByRole("heading", { name: "我的贡献" }),
  ).toHaveCount(0);
  await expect(
    header.getByRole("button", { name: "打开全局搜索" }),
  ).toBeVisible();
  if (!isMobile) {
    await expect(
      page.locator(".sidebar-header").getByRole("button", { name: "收起侧栏" }),
    ).toBeVisible();
  }
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      colorScheme,
    );
    const cardColor = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--card")
        .trim(),
    );
    const cardBackground = await page.evaluate((color) => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = color;
      document.body.append(probe);
      const background = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return background;
    }, cardColor);
    await expect(first).toHaveCSS("background-color", cardBackground);
    if (!isMobile)
      await expect(detail).toHaveCSS("background-color", cardBackground);
  }

  const toolbarBox = await toolbar.boundingBox();
  const detailBox = isMobile ? null : await detail.boundingBox();
  await list.hover();
  await page.mouse.wheel(0, 1500);
  await expect
    .poll(() => list.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  await last.scrollIntoViewIfNeeded();
  const listScroll = await list.evaluate((el) => el.scrollTop);
  expect(await toolbar.boundingBox()).toEqual(toolbarBox);
  if (!isMobile) expect(await detail.boundingBox()).toEqual(detailBox);
  await expect(
    page.getByRole("navigation", { name: "贡献分页" }),
  ).toBeInViewport();

  await last.click();
  await expect(
    detail.getByRole("heading", { name: "测试贡献 19" }),
  ).toBeInViewport();
  await expect
    .poll(() => detail.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(0);
  await detail.hover();
  await page.mouse.wheel(0, 1300);
  await expect
    .poll(() => detail.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  expect(await toolbar.boundingBox()).toEqual(toolbarBox);
  expect(
    await page.locator(".workspace-scroll").evaluate((el) => el.scrollTop),
  ).toBe(0);

  const detailScroll = await detail.evaluate((el) => el.scrollTop);
  await expect(title).toHaveText("测试贡献 19");
  await expect(
    header.getByRole("button", { name: "切换打开的页面" }),
  ).toHaveCount(0);
  await expect(header.getByRole("navigation")).toHaveCount(0);
  await page.goBack();
  await expect(title).toHaveText("我的贡献");
  await expect(last).toBeInViewport();
  expect(await list.evaluate((el) => el.scrollTop)).toBe(listScroll);

  await first.click();
  await expect(
    detail.getByRole("heading", { name: "测试贡献 0" }),
  ).toBeInViewport();
  expect(await detail.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(title).toHaveText("测试贡献 0");
  await page.goBack();
  await expect(title).toHaveText("我的贡献");
  await last.click();
  await expect(title).toHaveText("测试贡献 19");
  expect(await detail.evaluate((el) => el.scrollTop)).toBe(detailScroll);
  expect(detailRequests.get("con-19")).toBe(1);
  failDetail = true;
  await page.reload();
  await expect(detail.getByRole("alert")).toBeVisible();
  failDetail = false;
  await detail.getByRole("button", { name: "重新加载" }).click();
  await expect(
    detail.getByRole("heading", { name: "测试贡献 19" }),
  ).toBeVisible();
  await expect(title).toHaveText("测试贡献 19");
});
