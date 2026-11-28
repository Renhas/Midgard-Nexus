import { htmx } from "@lib/htmx";
import { getAlpine } from "@lib/alpine";
import { getOverlayLifecycleMixin } from "@vor/artworks/mixins/overlay_lifecycle";
import { getDatePickerMixin } from "@vor/artworks/mixins/datepicker";
import { getAttachMixin } from "@vor/artworks/mixins/attach";
import { getCoverMixin } from "@vor/artworks/mixins/cover";
import { getProgressMixin } from "@vor/artworks/mixins/progress";
import { getRatingMixin } from "@vor/artworks/mixins/rating";
import { getRelationsMixin } from "@vor/artworks/mixins/relations";
import { getStatusMixin } from "@vor/artworks/mixins/status";
import { getAgePickerMixin } from "@vor/artworks/mixins/age_picker";
import { getNumberWheelMixin } from "@vor/artworks/mixins/number_wheel";
import { getAttributeMixin } from "@vor/artworks/mixins/attributes";
import { getWorkFieldsMixin } from "@vor/artworks/mixins/work_fields";
import { getValidationMixin } from "@vor/artworks/mixins/validation";
import { clampProgress, resolveWorkProgressMeta } from "@vor/artworks/pure/progress";
import { firstTabWithErrors, tabHasErrors } from "@vor/artworks/pure/form_state";
import { getDomainConfig } from "@vor/shared/domain";
import { wheelDirection } from "@vor/shared/pure/wheel";
import { vorNotify } from "@vor/shared/toasts";
import { VorApi } from "@vor/artworks/api";

const ATTACH_PREF_STORAGE_KEY = "vor.add.attachEnabled";

const ADD_TABS = [
  { key: "main", label: "Основное", icon: "bi bi-card-text" },
  { key: "attributes", label: "Атрибуты", icon: "bi bi-tags" },
  { key: "relations", label: "Связи", icon: "bi bi-diagram-3" },
];

const FIELD_TAB_MAP = {
  title: "main",
  release_date: "main",
  age_rating: "main",
  external_link: "main",
  pages: "main",
  film_type: "main",
  duration_minutes: "main",
  episode_count: "main",
  description: "main",
  cover: "main",
  authors: "attributes",
  genres: "attributes",
  tags: "attributes",
  platforms: "attributes",
  relations_json: "relations",
};

function readAttachPreference() {
  try {
    const raw = window.localStorage?.getItem(ATTACH_PREF_STORAGE_KEY);
    if (raw === null) {
      return true;
    }
    return raw === "1" || raw === "true";
  } catch (error) {
    return true;
  }
}

function writeAttachPreference(enabled) {
  try {
    window.localStorage?.setItem(ATTACH_PREF_STORAGE_KEY, enabled ? "1" : "0");
  } catch (error) {
    // Ignore storage quota or private mode restrictions
  }
}

document.addEventListener("alpine:init", () => {
  getAlpine().data("vorAddOverlay", (opts = {}) => ({
    saveUrl: opts.saveUrl || "",
    saveAndAttachUrl: opts.saveAndAttachUrl || "",
    searchUrl: opts.searchUrl || "",
    previewUrl: opts.previewUrl || "",
    workUrlTemplate: opts.workUrlTemplate || "",
    relationSearchUrl: opts.relationSearchUrl || "",
    tabs: ADD_TABS,
    activeTab: "main",
    attachEnabled: readAttachPreference(),
    createAnother: false,
    selectedWorkId: null,
    createdWorkId: null,
    createdWorkType: "",
    attachModalOpen: false,
    saving: false,
    errors: {},
    formError: "",
    isHidden: false,
    timesCompleted: "",
    lastCompletedDate: "",
    ownedPlatformIds: [],
    ...getDatePickerMixin({ dateCursor: new Date() }),
    searchTimer: null,
    ...getCoverMixin(),
    ...getStatusMixin(),
    ...getRatingMixin(),
    ...getProgressMixin(),
    ...getRelationsMixin({ isAdd: true }),
    ...getAttachMixin({ attachUrl: opts.attachUrl }),
    ...getWorkFieldsMixin({ workType: opts.workType || getDomainConfig().workTypes.default }),
    ...getAgePickerMixin(),
    ...getValidationMixin(),
    ...getNumberWheelMixin(),
    ...getAttributeMixin({ catalogs: opts.catalogs }),
    ...getOverlayLifecycleMixin(),
    init() {
      this.syncProgressMeta();
      const recalc = () => this.syncProgressMeta();
      this.$watch("workType", recalc);
      this.$watch("filmType", recalc);
      this.$watch("pages", recalc);
      this.$watch("durationMinutes", recalc);
      this.$watch("episodeCount", recalc);
      this.$watch("platforms", (nextPlatforms) => {
        const validIds = new Set((nextPlatforms || []).map((item) => Number(item.id)));
        this.ownedPlatformIds = (this.ownedPlatformIds || []).filter((id) => validIds.has(Number(id)));
      });
    },
    setTab(tabKey) {
      if (this.tabs.some((tab) => tab.key === tabKey)) {
        this.activeTab = tabKey;
      }
    },
    tabHasError(tabKey) {
      return tabHasErrors(tabKey, this.errors, FIELD_TAB_MAP);
    },
    placeChipTip(el, tip) {
      if (!tip) {
        return;
      }
      const tipEl = el.querySelector(".vor-chip__tip");
      if (!tipEl) {
        return;
      }
      const rect = el.getBoundingClientRect();
      tipEl.style.setProperty("--tip-left", `${rect.left}px`);
      tipEl.style.setProperty("--tip-top", `${rect.bottom + 6}px`);
      tipEl.style.setProperty("--tip-shift-y", "0px");
    },
    setAttachEnabled(enabled) {
      this.attachEnabled = Boolean(enabled);
      writeAttachPreference(this.attachEnabled);
    },
    syncProgressMeta() {
      const progressConfig = getDomainConfig().progress;
      const meta = resolveWorkProgressMeta(this, progressConfig);
      this.progressMax = meta.maximum;
      this.progressUnit = meta.unit;
      this.progressStep = meta.step;
      this.progress = clampProgress(this.progress, this.progressMax);
    },
    isOwnedPlatform(id) {
      return (this.ownedPlatformIds || []).map(Number).includes(Number(id));
    },
    toggleOwnedPlatform(id) {
      const numericId = Number(id);
      const next = (this.ownedPlatformIds || []).map(Number);
      const index = next.indexOf(numericId);
      if (index > -1) {
        next.splice(index, 1);
      } else {
        next.push(numericId);
      }
      this.ownedPlatformIds = next;
    },
    setType(type) {
      if (this.workType === type) {
        return;
      }
      this.workType = type;
      this.genres = [];
      if (type !== "game") {
        this.platforms = [];
        this.ownedPlatformIds = [];
        if (this.openAttrAccordion === "platforms") {
          this.openAttrAccordion = null;
        }
      }
      this.clearSelection();
      this.refreshSearch();
    },
    onTitleInput() {
      const currentTitleErrors = this.errors.title || [];
      if (currentTitleErrors.length === 1 && currentTitleErrors?.persistent) {
        const { title, ...rest } = this.errors;
        this.errors = rest;
      }
      this.clearSelection();
      this.scheduleSearch();
    },
    scheduleSearch() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.refreshSearch(), 280);
    },
    onSuggestionClick(event) {
      const button = event.target.closest(".vor-suggestion-item");
      if (!button) {
        return;
      }
      this.selectWork(button.dataset.workId, button.dataset.previewUrl);
    },
    selectWork(id, previewUrl) {
      this.selectedWorkId = Number(id);
      this.createdWorkId = Number(id);
      this.createdWorkType = this.workType;
      const url = previewUrl || `${this.previewUrl}?type=${this.workType}&work_id=${id}`;
      htmx.ajax("GET", url, {
        target: "#add-preview",
        swap: "innerHTML",
      });
      this.clearSuggestions();
    },
    onPreviewClick(event) {
      const button = event.target.closest("[data-attach-preview]");
      if (!button) {
        return;
      }
      this.startAttachFromPreview(button.closest(".vor-preview-card"));
    },
    startAttachFromPreview(card) {
      if (!card) {
        return;
      }
      const rawMax = card.dataset.progressMax;
      this.progressMax = rawMax === "" || rawMax == null ? null : Number(rawMax);
      this.progressUnit = card.dataset.progressUnit || "";
      this.progressStep = Number(card.dataset.progressStep || 1);
      this.createdWorkId = this.selectedWorkId;
      this.createdWorkType = this.workType;
      this.resetAttachFields();
      this.attachModalOpen = true;
    },
    clearSelection() {
      this.selectedWorkId = null;
      this.createdWorkId = null;
      this.attachModalOpen = false;
      const preview = document.getElementById("add-preview");
      if (preview) {
        preview.innerHTML = "";
      }
      this.syncProgressMeta();
    },
    clearSuggestions() {
      const suggestions = document.getElementById("work-suggestions");
      if (suggestions) {
        suggestions.innerHTML = "";
      }
    },
    refreshSearch() {
      const query = String(this.title || "").trim();
      if (!query || !this.searchUrl) {
        this.clearSuggestions();
        return;
      }
      const params = new URLSearchParams({
        work_type: this.workType,
        q: query,
      });
      htmx.ajax("GET", `${this.searchUrl}?${params.toString()}`, {
        target: "#work-suggestions",
        swap: "innerHTML",
      });
    },
    onSuggestionsLoaded(owned) {
      const alreadyOwnedMessage = "Это произведение уже есть в вашем списке";
      if (owned) {
        this.errors = {
          ...this.errors,
          title: [{ message: alreadyOwnedMessage, persistent: true }],
        };
        return;
      }
      const currentTitleErrors = this.errors.title || [];
      if (currentTitleErrors.length === 1 && currentTitleErrors?.persistent) {
        const { title, ...rest } = this.errors;
        this.errors = rest;
      }
    },
    appendIds(body, name, items) {
      (items || []).forEach((item) => body.append(name, String(item.id)));
    },
    buildFormPayload() {
      const body = new FormData();
      body.append("work_type", this.workType);
      body.append("title", String(this.title || "").trim());
      body.append("description", this.description || "");
      body.append("release_date", this.releaseDate || "");
      body.append("age_rating", this.ageRating || "");
      body.append("external_link", this.externalLink || "");
      if (this.workType === "book") {
        body.append("pages", this.pages);
      }
      if (this.workType === "film") {
        body.append("film_type", this.filmType);
        body.append("duration_minutes", this.durationMinutes);
        if (this.filmType === "tv_show") {
          body.append("episode_count", this.episodeCount);
        }
      }
      this.appendIds(body, "authors", this.authors);
      this.appendIds(body, "genres", this.genres);
      this.appendIds(body, "tags", this.tags);
      if (this.workType === "game") {
        this.appendIds(body, "platforms", this.platforms);
      }
      if (this.coverFile) {
        body.append("cover", this.coverFile);
      }
      body.append("relations_json", this.relationsJson());

      if (this.attachEnabled) {
        body.append("status", this.status || getDomainConfig().statuses.default);
        body.append("rating", this.rating ? String(this.rating) : "");
        body.append("progress", String(this.progress || 0));
        if (this.isHidden) {
          body.append("is_hidden", "1");
        }
        if (this.timesCompleted !== "" && this.timesCompleted != null) {
          body.append("times_completed", String(this.timesCompleted));
        }
        if (this.lastCompletedDate) {
          body.append("last_completed_date", this.lastCompletedDate);
        }
        if (this.workType === "game") {
          (this.ownedPlatformIds || []).forEach((id) => body.append("owned_platforms", String(id)));
        }
      }
      return body;
    },
    async saveWork() {
      if (this.saving) {
        return;
      }
      if (this.coverFile) {
        this.assignCoverInput(this.coverFile);
      }
      const endpoint = this.attachEnabled && this.saveAndAttachUrl ? this.saveAndAttachUrl : this.saveUrl;
      const body = this.buildFormPayload();

      this.saving = true;
      this.formError = "";
      this.errors = {};
      try {
        const data = await VorApi.saveWork(endpoint, body);
        if (!data || !data.ok) {
          this.errors = (data && data.errors) || {};
          const errorTab = firstTabWithErrors(
            this.tabs.map((tab) => tab.key),
            this.errors,
            FIELD_TAB_MAP,
          );
          if (errorTab) {
            this.activeTab = errorTab;
          }
          const banner = this.formBanner();
          if (banner) {
            vorNotify.workSaveFailed(banner);
          } else if (data && !Object.keys(this.errors).length) {
            vorNotify.workSaveFailed();
          }
          return;
        }
        this.createdWorkId = data.work_id;
        this.createdWorkType = data.work_type || this.workType;
        const createdTitle = data.title || String(this.title || "").trim();
        const createdUrl = this.createdWorkUrl();
        const openHandler = (url) => this.openCreatedWork(url);

        if (data.attached) {
          vorNotify.workCreatedAndAttached({ title: createdTitle, url: createdUrl }, openHandler);
        } else {
          vorNotify.workCreated({ title: createdTitle, url: createdUrl }, openHandler);
        }
        this.refreshList();

        if (this.createAnother) {
          this.resetForm();
        } else {
          this.closeOverlay();
        }
      } catch (error) {
        this.formError = "Не удалось сохранить произведение";
      } finally {
        this.saving = false;
      }
    },
    createdWorkUrl() {
      if (!this.workUrlTemplate || !this.createdWorkId || !this.createdWorkType) {
        return "";
      }
      return this.workUrlTemplate
        .replace("__type__", encodeURIComponent(this.createdWorkType))
        .replace(/\/0\/?$/, `/${this.createdWorkId}/`);
    },
    openCreatedWork(url) {
      if (!url) {
        return;
      }
      htmx.ajax("GET", url, {
        target: "#vor-overlay",
        swap: "innerHTML",
      });
    },
    dismissModal() {
      this.attachModalOpen = false;
      this.syncProgressMeta();
    },
    resetTrackingFields() {
      this.resetAttachFields();
      this.isHidden = false;
      this.timesCompleted = "";
      this.lastCompletedDate = "";
      this.ownedPlatformIds = [];
      this.syncProgressMeta();
    },
    resetForm() {
      this.resetWorkFields();
      this.activeTab = "main";
      this.openAttrAccordion = null;
      this.relations = [];
      this.cancelRelationAdd();
      this.clearCover();
      this.clearSelection();
      this.clearSuggestions();
      this.createdWorkId = null;
      this.createdWorkType = "";
      this.errors = {};
      this.formError = "";
      this.resetTrackingFields();
    },
    onAttachSuccess() {
      const attachedTitle = String(this.title || "").trim();
      const attachedUrl = this.createdWorkUrl();
      this.attachModalOpen = false;
      vorNotify.workAttached({ title: attachedTitle, url: attachedUrl }, (url) => this.openCreatedWork(url));
      this.refreshList();
      this.closeOverlay();
    },
    onAttachError() {
      this.formError = "Не удалось добавить произведение в список";
    },
    onFilmTypeWheel(event) {
      const direction = wheelDirection(event.deltaY);
      if (!direction) {
        return;
      }
      const { default: defaultFilmType, options: filmOptions } = getDomainConfig().filmTypes;
      const options = filmOptions.map((item) => item.value);
      const index = Math.max(0, options.indexOf(this.filmType || defaultFilmType));
      const next = Math.max(0, Math.min(options.length - 1, index + direction));
      this.filmType = options[next];
    },
  }));
});
