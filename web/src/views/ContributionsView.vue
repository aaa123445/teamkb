<script setup>
import { ref, computed, inject, shallowReactive, watch, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  contributionId,
  contributionTabKey,
  workspaceTabsKey,
} from "../composables/workspaceTabs";
import { api, post } from "../services/api";
import { useResource } from "../composables/useResource";
import { notify, refreshStats, authVersion } from "../composables/workspace";
import { confirmAction } from "../composables/confirmation";
import {
  ArrowLeft,
  Files,
  Inbox,
  Plus,
  RefreshCw,
  LoaderCircle,
} from "lucide-vue-next";
import { plainText, relativeDate } from "../utils/format";
import MarkdownContent from "../components/MarkdownContent.vue";
import AsyncState from "../components/AsyncState.vue";
import "../styles/contributions.css";
const route = useRoute(),
  router = useRouter(),
  workspaceTabs = inject(workspaceTabsKey),
  review = computed(() => route.path === "/review"),
  status = ref(review.value ? "pending" : ""),
  page = ref(1),
  detailRoot = ref(null),
  listRoot = ref(null),
  activeId = computed(() => contributionId(route)),
  noteInput = ref(null);
const details = shallowReactive(new Map());
const detailTab = (id) =>
  workspaceTabs.tabs.find(
    (tab) => tab.key === contributionTabKey(route.path, id),
  );
const current = computed(() => details.get(activeId.value));
const selected = computed(() => current.value?.item);
const checkedIds = ref(new Set());
const reviewBusy = ref(false);
const batchPublishing = ref(false);
const batchResult = ref(null);
const noteOpen = ref(false);
const canReviewSelected = computed(
  () => review.value && selected.value?.status === "pending",
);
const note = computed({
  get: () => current.value?.note ?? "",
  set: (value) => {
    if (current.value) current.value.note = value;
  },
});
let listScrollTop = 0;
let openedFromCard = false;
const labels = {
  draft: "草稿",
  pending: "待审核",
  published: "已发布",
  changes_requested: "需修改",
  rejected: "已拒绝",
};
const { data, loading, error, reload } = useResource(
  () =>
    api(
      "/contributions?" +
        new URLSearchParams({
          review: review.value,
          status: status.value,
          page: page.value,
        }),
    ),
  [review, status, page],
);
const pendingItems = computed(
  () => data.value?.items?.filter((item) => item.status === "pending") ?? [],
);
const checkedItems = computed(() =>
  pendingItems.value.filter(({ id }) => checkedIds.value.has(id)),
);
const allChecked = computed(
  () =>
    pendingItems.value.length > 0 &&
    checkedItems.value.length === pendingItems.value.length,
);

function toggleChecked(id, checked) {
  if (checked) checkedIds.value.add(id);
  else checkedIds.value.delete(id);
}

function togglePage(checked) {
  checkedIds.value = new Set(
    checked ? pendingItems.value.map(({ id }) => id) : [],
  );
}

function closeDetail() {
  router.push({ path: route.path });
}

function newDetail() {
  return shallowReactive({
    item: null,
    note: "",
    scrollTop: 0,
    loading: false,
    error: "",
  });
}
async function loadDetail(id) {
  const tab = detailTab(id);
  if (!tab) return;
  const entry = details.get(id) ?? newDetail();
  details.set(id, entry);
  if (entry.item || entry.loading) return;
  entry.loading = true;
  entry.error = "";
  try {
    entry.item = await api("/contributions/" + encodeURIComponent(id));
    if (detailTab(id) === tab)
      workspaceTabs.setTitle(tab.key, entry.item.title);
  } catch (e) {
    entry.error = e.message;
  } finally {
    entry.loading = false;
  }
}
async function open(item) {
  if (activeId.value === item.id) return;
  openedFromCard = true;
  const target = { path: route.path, query: { contribution: item.id } };
  try {
    if (!(await router.push(target))) {
      const tab = detailTab(item.id);
      if (tab && !current.value?.item)
        workspaceTabs.setTitle(tab.key, item.title);
    }
  } finally {
    openedFromCard = false;
  }
}
watch(workspaceTabs.cacheNames, () => {
  for (const id of details.keys()) {
    if (!detailTab(id)) details.delete(id);
  }
});
watch(workspaceTabs.contributionUpdate, (update) => {
  if (!update) return;
  const { id, ids = [id], reviewedIn } = update;
  if (reviewedIn === route.path) return;
  for (const updatedId of ids) details.delete(updatedId);
  if (ids.includes(activeId.value)) loadDetail(activeId.value);
  reload();
});
watch(authVersion, () => {
  details.clear();
  checkedIds.value.clear();
  batchResult.value = null;
  if (activeId.value) loadDetail(activeId.value);
});
watch([status, page], () => {
  listScrollTop = 0;
  checkedIds.value.clear();
  batchResult.value = null;
});
watch(
  activeId,
  async (id, previous) => {
    noteOpen.value = false;
    const previousEntry = details.get(previous);
    if (previousEntry && detailRoot.value)
      previousEntry.scrollTop = detailRoot.value.scrollTop;
    if (listRoot.value?.clientHeight) listScrollTop = listRoot.value.scrollTop;

    if (id) loadDetail(id);
    await nextTick();
    if (activeId.value !== id) return;
    if (detailRoot.value && id) {
      detailRoot.value.scrollTop = current.value?.scrollTop ?? 0;
      if (openedFromCard && matchMedia("(max-width: 700px)").matches)
        detailRoot.value.focus({ preventScroll: true });
    }
    if (listRoot.value?.clientHeight) listRoot.value.scrollTop = listScrollTop;
  },
  { immediate: true },
);

function reviewContribution(id, action, note = "") {
  return post("/contributions/" + encodeURIComponent(id) + "/review", {
    action,
    note,
  });
}

async function refreshAfterReview(ids) {
  if (ids.length) {
    workspaceTabs.contributionUpdate.value = { ids, reviewedIn: route.path };
    refreshStats().catch(() => {});
  }
  await reload();
  if (data.value && !data.value.items?.length && page.value > 1) {
    page.value = Math.max(1, Math.ceil(data.value.total / 20));
  }
}

async function decide(action) {
  const entry = current.value;
  if (!canReviewSelected.value || reviewBusy.value) return;
  if (action !== "publish" && !entry.note.trim()) {
    notify("请填写审核意见，让贡献者知道需要如何改进。", "error");
    noteOpen.value = true;
    await nextTick();
    noteInput.value?.focus();
    return;
  }
  const auth = authVersion.value;
  reviewBusy.value = true;
  try {
    const item = await reviewContribution(entry.item.id, action, entry.note);
    if (auth !== authVersion.value) return;
    entry.item = item;
    checkedIds.value.delete(item.id);
    noteOpen.value = false;
    notify("审核操作已保存");
    await refreshAfterReview([item.id]);
  } catch (e) {
    if (auth === authVersion.value) notify(e.message, "error");
  } finally {
    reviewBusy.value = false;
  }
}

async function publishBatch() {
  if (reviewBusy.value || loading.value || !checkedItems.value.length) return;
  const items = checkedItems.value;
  const auth = authVersion.value;
  reviewBusy.value = true;
  try {
    const confirmed = await confirmAction({
      title: "批量审核并发布？",
      message: `将发布已选的 ${items.length} 条待审核贡献。`,
      confirmLabel: "确认发布",
    });
    if (!confirmed || auth !== authVersion.value) return;

    const succeeded = [];
    const failed = [];
    batchPublishing.value = true;
    batchResult.value = null;
    for (const item of items) {
      if (auth !== authVersion.value) return;
      try {
        const updated = await reviewContribution(item.id, "publish");
        if (auth !== authVersion.value) return;
        const entry = details.get(item.id);
        if (entry) entry.item = updated;
        checkedIds.value.delete(item.id);
        succeeded.push(item.id);
      } catch (e) {
        if (auth !== authVersion.value) return;
        failed.push({ id: item.id, title: item.title, message: e.message });
      }
    }
    await refreshAfterReview(succeeded);
    if (auth === authVersion.value)
      batchResult.value = { published: succeeded.length, failed };
  } finally {
    batchPublishing.value = false;
    reviewBusy.value = false;
  }
}
</script>
<template>
  <section class="contributions-page" :class="{ 'has-detail': activeId }">
    <div class="contribution-toolbar">
      <div class="contribution-tabs" aria-label="贡献状态筛选">
        <button
          :class="{ active: status === '' }"
          :aria-pressed="status === ''"
          :disabled="reviewBusy"
          @click="
            status = '';
            page = 1;
          "
        >
          全部</button
        ><button
          v-for="(name, value) in labels"
          :key="value"
          :class="{ active: status === value }"
          :aria-pressed="status === value"
          :disabled="reviewBusy"
          @click="
            status = value;
            page = 1;
          "
        >
          {{ name
          }}<small v-if="status === value">{{ data?.total ?? "—" }}</small>
        </button>
      </div>
      <div class="contribution-actions">
        <button
          type="button"
          class="icon-button"
          aria-label="刷新"
          title="刷新"
          :disabled="loading || reviewBusy"
          @click="reload"
        >
          <RefreshCw :size="17" :class="{ spin: loading }" aria-hidden="true" />
        </button>
        <RouterLink
          to="/contribute"
          class="icon-button"
          aria-label="新增知识"
          title="新增知识"
        >
          <Plus :size="19" aria-hidden="true" />
        </RouterLink>
      </div>
    </div>
    <div
      v-if="activeId || (review && (pendingItems.length || reviewBusy))"
      class="contribution-taskbar"
    >
      <div
        v-if="review && (pendingItems.length || reviewBusy)"
        class="contribution-batch-actions"
        role="group"
        aria-label="批量审核工具栏"
      >
        <label class="contribution-select-page">
          <input
            type="checkbox"
            :checked="allChecked"
            :indeterminate.prop="checkedItems.length > 0 && !allChecked"
            :disabled="loading || reviewBusy"
            @change="togglePage($event.target.checked)"
          />
          全选本页待审核
        </label>
        <span class="hint">已选 {{ checkedItems.length }} 条</span>
        <button
          type="button"
          class="button primary"
          :disabled="loading || reviewBusy || !checkedItems.length"
          @click="publishBatch"
        >
          <LoaderCircle
            v-if="batchPublishing"
            class="spin"
            :size="14"
            aria-hidden="true"
          />
          {{ batchPublishing ? "批量发布中…" : "批量审核并发布" }}
        </button>
      </div>
      <div
        v-if="activeId"
        class="contribution-detail-actions"
        role="group"
        aria-label="贡献详情工具栏"
      >
        <button
          type="button"
          class="icon-button"
          aria-label="返回列表"
          title="返回列表"
          @click="closeDetail"
        >
          <ArrowLeft :size="17" aria-hidden="true" />
        </button>
        <RouterLink
          v-if="
            !review && ['draft', 'changes_requested'].includes(selected?.status)
          "
          :to="{ path: '/contribute', query: { edit: selected.id } }"
          class="button primary"
          >继续编辑</RouterLink
        >
        <RouterLink
          v-if="selected?.published_doc_id"
          :to="{ name: 'document', params: { id: selected.published_doc_id } }"
          class="button"
          >阅读已发布知识 →</RouterLink
        >
        <template v-if="canReviewSelected">
          <button
            type="button"
            class="button"
            :aria-expanded="noteOpen"
            @click="noteOpen = !noteOpen"
          >
            审核意见
          </button>
          <button
            type="button"
            class="button"
            :disabled="reviewBusy"
            @click="decide('changes_requested')"
          >
            退回修改
          </button>
          <button
            type="button"
            class="button danger"
            :disabled="reviewBusy"
            @click="decide('reject')"
          >
            拒绝
          </button>
          <button
            type="button"
            class="button primary"
            :disabled="reviewBusy"
            @click="decide('publish')"
          >
            审核并发布
          </button>
        </template>
      </div>
      <label
        v-if="canReviewSelected && noteOpen"
        class="contribution-review-note field"
      >
        审核意见
        <textarea
          ref="noteInput"
          v-model="note"
          rows="2"
          maxlength="4000"
          :disabled="reviewBusy"
          placeholder="说明发布理由或需要补充的内容"
        />
      </label>
    </div>
    <div v-if="batchResult" class="panel contribution-batch-result">
      <p role="status">
        已发布 {{ batchResult.published }} 条，{{ batchResult.failed.length }}
        条未确认发布
      </p>
      <details v-if="batchResult.failed.length">
        <summary>查看未确认原因</summary>
        <ul>
          <li v-for="item in batchResult.failed" :key="item.id">
            <strong>{{ item.title }}</strong> · {{ item.message }}
          </li>
        </ul>
      </details>
    </div>
    <AsyncState :loading="loading" :error="error" @retry="reload"
      ><div
        :class="[
          'kb-review-layout',
          'contributions-layout',
          { 'has-selection': activeId },
        ]"
      >
        <div class="contribution-list">
          <div
            ref="listRoot"
            class="contribution-items"
            role="region"
            aria-label="贡献列表"
            tabindex="0"
          >
            <div
              v-for="item in data?.items"
              :key="item.id"
              class="contribution-option"
              :class="{ 'has-checkbox': review && item.status === 'pending' }"
            >
              <input
                v-if="review && item.status === 'pending'"
                type="checkbox"
                class="contribution-item-checkbox"
                :aria-label="'选择 ' + item.title"
                :checked="checkedIds.has(item.id)"
                :disabled="reviewBusy"
                @change="toggleChecked(item.id, $event.target.checked)"
              />
              <button
                class="panel kb-contribution"
                :class="{ active: activeId === item.id }"
                :aria-current="activeId === item.id ? 'true' : undefined"
                @click="open(item)"
              >
                <span class="badge status-badge" :data-status="item.status">{{
                  labels[item.status]
                }}</span>
                <h3>{{ item.title }}</h3>
                <p v-if="item.summary" class="contribution-summary">
                  {{ plainText(item.summary) }}
                </p>
                <small
                  >{{
                    item.source === "agent" ? "Agent 自动沉淀" : "成员贡献"
                  }}
                  · {{ relativeDate(item.updated_at) }}</small
                >
              </button>
            </div>
            <div v-if="!data?.total" class="contribution-empty">
              <Inbox :size="29" />
              <h3>
                {{
                  review
                    ? "待审核的贡献都处理完了"
                    : "你的第一份分享，从这里开始"
                }}
              </h3>
              <p>
                {{
                  review
                    ? "新的经验到来时，会出现在这里。"
                    : "记录一个值得复用的解决方案，让团队少走弯路。"
                }}
              </p>
              <RouterLink v-if="!review" to="/contribute" class="button primary"
                >开始贡献</RouterLink
              >
            </div>
          </div>
          <nav
            v-if="data?.total > 20"
            class="kb-pagination"
            aria-label="贡献分页"
          >
            <button
              class="button"
              :disabled="reviewBusy || page <= 1"
              @click="page--"
            >
              上一页</button
            ><span
              >{{ page }} /
              {{ Math.max(1, Math.ceil((data?.total || 0) / 20)) }}</span
            ><button
              class="button"
              :disabled="reviewBusy || page * 20 >= (data?.total || 0)"
              @click="page++"
            >
              下一页
            </button>
          </nav>
        </div>
        <article
          ref="detailRoot"
          class="panel kb-review-detail contribution-detail"
          aria-label="贡献详情"
          tabindex="0"
        >
          <div v-if="current?.loading" class="async-state" role="status">
            <LoaderCircle class="spin" :size="24" />正在加载贡献详情…
          </div>
          <p v-if="current?.error" class="error-text" role="alert">
            {{ current.error }}
            <button type="button" class="button" @click="loadDetail(activeId)">
              重新加载
            </button>
          </p>
          <template v-if="selected"
            ><div class="section-heading">
              <h2>{{ selected.title }}</h2>
              <span class="badge status-badge" :data-status="selected.status">{{
                labels[selected.status]
              }}</span>
            </div>
            <p v-if="selected.target_doc_id" class="hint">
              更新建议 · 基于版本 {{ selected.base_version }}
              <RouterLink
                :to="{
                  name: 'document',
                  params: { id: selected.target_doc_id },
                }"
                >查看原文 →</RouterLink
              >
            </p>
            <div v-if="selected.similar.length" class="kb-callout">
              <strong>相似知识</strong>
              <p v-for="s in selected.similar" :key="s.id">
                <RouterLink :to="{ name: 'document', params: { id: s.id } }">{{
                  s.title
                }}</RouterLink>
                · {{ Math.round(s.similarity * 100) }}%
              </p>
            </div>
            <div class="review-content">
              <MarkdownContent :content="selected.content" />
            </div>
            <div
              v-if="
                selected.source === 'agent' ||
                selected.payload.problem ||
                selected.payload.verification
              "
              class="kb-callout"
            >
              <h3>验证材料</h3>
              <p
                v-for="field in [
                  'problem',
                  'solution',
                  'verification',
                  'limitations',
                ]"
                :key="field"
              >
                <strong
                  >{{
                    {
                      problem: "问题",
                      solution: "方案",
                      verification: "验证",
                      limitations: "限制",
                    }[field]
                  }}：</strong
                >{{ selected.payload[field] }}
              </p>
              <span class="badge">{{
                selected.quality.eligible ? "完整性检查通过" : "材料待完善"
              }}</span>
            </div>
            <div v-if="selected.review_note" class="kb-callout">
              <strong>审核意见</strong>
              <p>{{ selected.review_note }}</p>
            </div>
            <h3 class="kb-history-title">操作记录</h3>
            <p v-for="event in selected.events" :key="event.id" class="hint">
              {{ new Date(event.created_at * 1000).toLocaleString() }} ·
              {{ event.actor }} ·
              {{
                {
                  save: "保存草稿",
                  submit: "提交审核",
                  publish: "发布",
                  changes_requested: "退回修改",
                  reject: "拒绝",
                }[event.action] || event.action
              }}
              {{ event.note }}
            </p></template
          >
          <div
            v-else-if="!current?.loading && !current?.error"
            class="review-placeholder"
          >
            <span><Files :size="30" /></span>
            <p>选择一条贡献查看详情</p>
          </div>
        </article>
      </div></AsyncState
    >
  </section>
</template>
