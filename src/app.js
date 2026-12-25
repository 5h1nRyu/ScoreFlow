(function startApplication() {
  "use strict";

  const { animation, backgroundColor, brandColor, useBackgroundImage, debug, layout } = APP_CONFIG;
  let title;
  let chartConfig;
  // 导出器在脚本运行前注入；从启动阶段就禁止自动播放。
  let exportMode = Boolean(globalThis.__VIDEO_EXPORT_REQUEST__);
  let disposed = false;
  let dataPromise = null;
  let application = null;
  let initializing = null;
  let heroModulePromise = null;
  const loadHeroModule = () => heroModulePromise ??= import("./hero-show/integration.js?v=20261101-center");
  const dataController = new AbortController();

  // 先在固定设计尺寸中完成排版，再整体缩放；黑边由 body 提供。
  function fitPresentation() {
    const viewport = document.documentElement;
    const scale = Math.min(viewport.clientWidth / 1600, viewport.clientHeight / 900);
    document.getElementById("presentation").style.setProperty("--presentation-scale", String(scale));
  }

  // 将布局比例转换为 CSS 百分比
  function percentage(value, name) {
    if (!Number.isFinite(value) || value <= 0 || value >= 1) {
      throw new Error(`${name} 必须是大于 0 且小于 1 的数字`);
    }
    return `${value * 100}%`;
  }

  // 校验并将页面外观配置写入样式表
  function applyAppearance() {
    if (typeof useBackgroundImage !== "boolean") {
      throw new Error("useBackgroundImage 必须是布尔值");
    }
    if (!CSS.supports("color", backgroundColor)) {
      throw new Error(`背景颜色“${backgroundColor}”无效`);
    }
    document.documentElement.style.setProperty("--background-color", backgroundColor);
    if (typeof brandColor !== "string" || !CSS.supports("color", brandColor)) {
      throw new Error(`brandColor 品牌颜色“${brandColor}”无效`);
    }
    document.documentElement.style.setProperty("--brand-color", brandColor);
    document.body.classList.toggle("page--image-background", useBackgroundImage);
    if (typeof debug.showLayoutBorders !== "boolean") {
      throw new Error("debug.showLayoutBorders 必须是布尔值");
    }
    document.getElementById("dashboard").classList.toggle(
        "dashboard--debug-layout", debug.showLayoutBorders
    );
  }

  // 校验配置并把布局参数写入页面
  function applyLayout() {
    const dashboard = document.getElementById("dashboard");
    const { pageMargin, rows, chartColumns } = layout;
    const verticalTotal = pageMargin.top + rows.title + rows.chart + pageMargin.bottom;
    if (Math.abs(verticalTotal - 1) > Number.EPSILON * 10) {
      throw new Error("layout 的纵向比例之和必须为 1");
    }
    // 两个表格共用同一列，切换时保持表格与折线图宽度不变。
    const tableWidth = chartColumns.dataTable;
    const scoreChartWidth = 1 - pageMargin.horizontal * 2 - tableWidth;
    if (!Number.isFinite(title.fontSize) || title.fontSize <= 0) {
      throw new Error("title.fontSize 必须是大于 0 的数字");
    }
    if (!Number.isInteger(title.fontWeight) || title.fontWeight < 100 || title.fontWeight > 900) {
      throw new Error("title.fontWeight 必须是 100 到 900 的整数");
    }
    if (typeof title.text !== "string" || title.text.length === 0) {
      throw new Error("title.text 必须是非空字符串");
    }
    const variables = {
      "--page-horizontal-margin": [pageMargin.horizontal, "layout.pageMargin.horizontal"],
      "--page-top-margin": [pageMargin.top, "layout.pageMargin.top"],
      "--page-bottom-margin": [pageMargin.bottom, "layout.pageMargin.bottom"],
      "--title-height": [rows.title, "layout.rows.title"],
      "--chart-height": [rows.chart, "layout.rows.chart"],
      "--data-table-width": [tableWidth, "layout.chartColumns.dataTable"],
      "--score-chart-width": [scoreChartWidth, "layout.chartColumns.dataTable 对应的剩余折线图比例"]
    };
    Object.entries(variables).forEach(([property, [value, name]]) => {
      dashboard.style.setProperty(property, percentage(value, name));
    });
    dashboard.style.setProperty("--title-font-size", `${title.fontSize}px`);
    dashboard.style.setProperty("--title-font-weight", String(title.fontWeight));
    const titleElement = document.getElementById("dashboardTitleText");
    titleElement.setAttribute("aria-label", title.text);
    // 主标题从背景停留阶段起显示，不参与图表内容的入场动画。
    titleElement.textContent = title.text;
  }

  function fitDataTableWidth(teamTable) {
    const panelStyle = getComputedStyle(document.querySelector(".table-instrument"));
    const slotStyle = getComputedStyle(document.getElementById("teamTableSlot"));
    const insets = parseFloat(slotStyle.left) + parseFloat(slotStyle.right)
        + parseFloat(panelStyle.borderLeftWidth) + parseFloat(panelStyle.borderRightWidth);
    const width = Math.min(teamTable.getRequiredWidth() + insets,
        document.getElementById("dashboard").clientWidth * layout.chartColumns.dataTable);
    const dashboard = document.getElementById("dashboard");
    dashboard.style.setProperty("--data-table-width", `${width}px`);
    dashboard.style.setProperty("--score-chart-width",
        `calc(${(1 - 2 * layout.pageMargin.horizontal) * 100}% - ${width}px)`);
  }

  function fitProgressScale(gameCount) {
    const progress = document.getElementById("missionProgress");
    const counter = document.getElementById("missionGame");
    // Keep the bar width constant when the completed count gains another digit.
    counter.style.minWidth = `${2 * Math.max(2, String(gameCount).length) + 3}ch`;
    const style = getComputedStyle(progress);
    const width = progress.clientWidth
        - ["paddingLeft", "paddingRight"]
            .reduce((sum, property) => sum + parseFloat(style[property]), 0);
    if (width <= 0) return;
    let gamesPerTick = 1;
    let spacing = width / gameCount;
    // Halve/double the tick count, keeping each tick tied to a power-of-two game interval.
    while (spacing < 12) { gamesPerTick *= 2; spacing *= 2; }
    while (spacing > 24) { gamesPerTick /= 2; spacing /= 2; }
    progress.style.setProperty("--progress-tick-spacing", `${spacing}px`);
    progress.dataset.gamesPerTick = String(gamesPerTick);
  }

  let previousEntranceProgress = null;
  function renderEntrance({ phase, entranceProgress }) {
    document.getElementById("dashboard").dataset.phase = phase;
    if (entranceProgress === previousEntranceProgress) return;
    previousEntranceProgress = entranceProgress;
    const easedProgress = entranceProgress * entranceProgress * (3 - 2 * entranceProgress);
    document.getElementById("scoreChart").style.opacity = String(easedProgress);

  }

  // 调试时保留从 game0 到指定 gameId 的数据，并同步截断各队积分序列。
  function limitDataForDebug(data) {
    const { finalGameId } = debug;
    if (finalGameId === -1) return data;
    if (!Number.isInteger(finalGameId) || finalGameId <= 0 || finalGameId >= data.games.length) {
      throw new Error(`debug.finalGameId 必须是 -1，或大于 0 且小于 ${data.games.length} 的整数`);
    }

    const length = finalGameId + 1;
    return Object.freeze({
      games: Object.freeze(data.games.slice(0, length)),
      teams: Object.freeze(data.teams.map(team => Object.freeze({
        ...team,
        values: Object.freeze(team.values.slice(0, length))
      })))
    });
  }

  function assertOpen() {
    if (disposed) throw new Error("ScoreFlow 已释放，请重新打开页面");
  }

  function loadData() {
    assertOpen();
    if (!dataPromise) dataPromise = (async () => {
      const month = await MonthData.load({ baseUrl: document.baseURI, signal: dataController.signal });
      const data = limitDataForDebug(TeamData.combineWithGames(month.teamData, month.gameData));
      title = { ...APP_CONFIG.title, text: month.chart.title };
      chartConfig = { ...APP_CONFIG, title, xAxis: { ...APP_CONFIG.xAxis,
        labels: { ...APP_CONFIG.xAxis.labels, initialText: month.chart.initialText, finalText: month.chart.finalText }
      } };
      const heroModule = await loadHeroModule();
      const hero = heroModule.createHeroPresentation(month.hero, month.heroTeam);
      data.teams.forEach((team, index) => {
        if (!CSS.supports("color", team.color)) throw new Error(`第 ${index + 1} 支队伍的 color“${team.color}”无效`);
      });
      ScoreTimeline.getCycleDuration(animation, data.games.length - 1);
      assertOpen();
      return { ...data, hero, month: month.month, heroMonth: month.heroMonth };
    })();
    return dataPromise;
  }

  function destroyApplication() {
    if (!application) return;
    const previous = application;
    application = null;
    previous.timeline.destroy();
    previous.heroShow.destroy();
    previous.resizeObserver?.disconnect();
    document.removeEventListener("keydown", previous.onKeydown);
    previous.chart.destroy();
    previous.gameTable.destroy();
    previous.teamTable.destroy();
  }

  async function initialize(options) {
    assertOpen();
    const presentation = document.getElementById("presentation");
    presentation.classList.remove("presentation--ready");
    presentation.setAttribute("aria-busy", "true");
    fitPresentation();
    applyAppearance();
    previousEntranceProgress = null;
    const data = await loadData();
    applyLayout();
    await Promise.all([
      ScoreResources.prepareImage(document.querySelector(".creator-brand__logo"), true),
      ScoreResources.prepareFont(title.text + data.games.map(game => game.info).join("")),
      ScoreResources.prepareBackground(Boolean(options))
    ]);
    assertOpen();
    const manual = Boolean(options);
    const components = [];
    try {
      const heroShow = await data.hero.createHeroShow(document.getElementById("heroShow"));
      components.push(heroShow);
      assertOpen();
      const chart = ScoreChart.createScoreChart(
          document.getElementById("scoreChart"), data.teams, data.games, chartConfig,
          // 应用级尺寸观察统一重绘所有组件；导出不注册任何尺寸观察回调。
          { manual: true, deviceScaleFactor: options?.deviceScaleFactor }
      );
      components.push(chart);
      const gameTable = GameTable.createGameTable(
          document.getElementById("gameTable"), document.getElementById("teamTableSlot"),
          data.games, APP_CONFIG.gameTable, data.month, data.teams
      );
      components.push(gameTable);
      const teamTable = TeamTable.createTeamTable(
          document.getElementById("teamTableSlot"), data.teams, APP_CONFIG.teamTable
      );
      components.push(teamTable);
      fitDataTableWidth(teamTable);
      const timeline = ScoreTimeline.createTimeline({ animation, finalGame: data.games.length - 1, manual, heroDuration: heroShow.durationMs });
      components.push(timeline);
      let lastState = null;
      let paused = false;
      const onKeydown = event => {
        if (exportMode || event.code !== "Space" || event.altKey || event.ctrlKey || event.metaKey) return;
        const target = event.target;
        if (target instanceof HTMLElement
            && (target.isContentEditable || target.closest("input, textarea, select, button"))) return;
        event.preventDefault();
        if (event.repeat) return;
        paused = !paused;
        if (paused) timeline.pause();
        else timeline.resume();
      };
      timeline.subscribe(renderEntrance);
      // 先设置表格可见性，再测量尺寸、绘制当前帧。
      // During the wipe, keep the completed ScoreFlow overview underneath.
      const scoreState = state => state.heroActive ? { ...state, phase: "restart-hold" } : state;
      const panelTitle = document.getElementById("dataPanelTitle");
      timeline.subscribe(state => {
        const view = scoreState(state);
        gameTable.render(view);
        const heading = view.phase === "overview" || view.phase === "restart-hold" ? "队伍排名" : "一位展示";
        if (panelTitle.textContent !== heading) panelTitle.textContent = heading;
      });
      timeline.subscribe(state => teamTable.render(scoreState(state)));
      timeline.subscribe(state => chart.render(scoreState(state)));
      timeline.subscribe(heroShow.render);
      const currentGameElement = document.getElementById("missionGameCurrent");
      document.getElementById("missionGameTotal").textContent = String(data.games.length).padStart(2, "0");
      timeline.subscribe(state => {
        currentGameElement.textContent = String(Math.max(0, state.tableCompletedGame + 1)).padStart(2, "0");
        const progress = state.replayProgress * 100;
        const progressElement = document.getElementById("missionProgress");
        progressElement.setAttribute("aria-valuenow", String(Math.round(progress)));
        progressElement.firstElementChild.style.width = progress + '%';
      });
      timeline.subscribe(state => { lastState = state; });
      const resizeObserver = manual ? null : new ResizeObserver(() => {
        fitPresentation();
        if (lastState) timeline.renderAt(lastState.elapsed, 0);
        fitProgressScale(data.games.length);
      });
      resizeObserver?.observe(document.documentElement);
      if (!manual) {
        document.addEventListener("keydown", onKeydown);
      }
      application = { timeline, chart, gameTable, teamTable, heroShow, resizeObserver, onKeydown };
      await Promise.all([gameTable.ready, teamTable.ready]);
      assertOpen();
      timeline.renderAt(0, 0);
      fitProgressScale(data.games.length);
      chart.finishFrame();
      document.getElementById("dataError").hidden = true;
      // 字体、表格最终列宽和首帧全部确定后才显示，避免开场布局跳变。
      presentation.classList.add("presentation--ready");
      presentation.setAttribute("aria-busy", "false");
      return application;
    } catch (error) {
      if (application) destroyApplication();
      else components.reverse().forEach(component => component.destroy());
      throw error;
    }
  }

  async function getManifest() {
    const data = await loadData();
    const durationMs = ScoreTimeline.getCycleDuration(animation, data.games.length - 1, data.hero.durationMs);
    if (!(durationMs > 0 && durationMs <= 24 * 60 * 60 * 1000)) throw new Error("导出时长必须在 0 到 24 小时之间");
    if (typeof title.text !== "string" || !title.text.trim()) throw new Error("导出名称不能为空");
    // 元数据只加载数据，不创建组件、不依赖 prepare，更不启动播放。
    return { name: title.text, durationMs, recommendedViewport: { width: 1600, height: 900 }, supportsSeeking: false };
  }

  async function prepare(options) {
    assertOpen();
    exportMode = true;
    // 若在普通页面上手动调用接口，也先停下播放，再等初始化完成并重建。
    application?.timeline.stop();
    if (initializing) await initializing.catch(() => {});
    assertOpen();
    destroyApplication();
    document.documentElement.style.width = `${options.viewport.width}px`;
    document.documentElement.style.height = `${options.viewport.height}px`;
    initializing = initialize(options);
    await initializing;
  }

  function reset() {
    assertOpen();
    const { timeline, chart, gameTable, teamTable } = application;
    timeline.reset();
    chart.reset();
    gameTable.reset();
    teamTable.reset();
    previousEntranceProgress = null;
    timeline.renderAt(0, 0);
    chart.finishFrame();
    document.documentElement.getBoundingClientRect();
  }

  function renderFrame(frame) {
    assertOpen();
    application.timeline.renderAt(frame.timeMs, frame.deltaMs);
    application.chart.finishFrame();
    // DOM 样式与布局同步提交，Canvas 2D 已同步绘制，不需要计时器或实时循环推进。
    document.documentElement.getBoundingClientRect();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    dataController.abort();
    destroyApplication();
  }

  globalThis.ScoreApplication = Object.freeze({ getManifest, prepare, reset, renderFrame, dispose });
  if (!exportMode) {
    initializing = initialize(null);
    initializing.then(result => {
      if (!disposed && !exportMode) result.timeline.start();
    }).catch(error => {
      if (disposed) return;
      const message = error instanceof Error ? error.message : String(error);
      const errorElement = document.getElementById("dataError");
      errorElement.textContent = `无法加载页面数据：${message}`;
      errorElement.hidden = false;
      console.error(error);
    });
  }
}());
