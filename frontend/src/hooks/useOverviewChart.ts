import type { ECharts, EChartsOption } from "echarts";
import { onMounted, onUnmounted, shallowRef } from "vue";

/** echarts 近 1 MB，改成真正需要画图时才拉取，登录页不再为它付费。 */
const loadEcharts = () => import("echarts");

/** 与 new graphic.LinearGradient(0, 0, 0, 1, stops) 等价的声明式写法，免除对 graphic 的静态依赖。 */
function verticalGradient(stops: Array<{ offset: number; color: string }>) {
  return { type: "linear" as const, x: 0, y: 0, x2: 0, y2: 1, colorStops: stops };
}

export function useSimpleChart(dom: string) {
  return useChart(dom, getSimpleChartDefaultOption);
}

export function useOverviewChart(dom: string) {
  return useChart(dom, getChartDefaultOption);
}

function useChart(dom: string, getDefaultOption: () => EChartsOption) {
  const chart = shallowRef<ECharts>();
  let pendingOption: EChartsOption | undefined;

  onMounted(async () => {
    const element = document.getElementById(dom);
    if (!element) return;
    const { init } = await loadEcharts();
    if (!element.isConnected) return;

    const instance = init(element);
    instance.setOption(getDefaultOption());
    if (pendingOption) instance.setOption(pendingOption);
    pendingOption = undefined;
    chart.value = instance;
  });

  onUnmounted(() => {
    chart.value?.dispose();
    chart.value = undefined;
  });

  return {
    instance: chart,
    setOption: (option: EChartsOption) => {
      if (chart.value) chart.value.setOption(option);
      else pendingOption = option;
    }
  };
}

function getChartDefaultOption(): EChartsOption {
  return {
    tooltip: {
      trigger: "axis",
      backgroundColor: "rgba(20, 24, 35, 0.85)",
      borderColor: "rgba(67, 145, 250, 0.3)",
      borderWidth: 1,
      padding: [6, 10],
      textStyle: {
        color: "#e0e6f0",
        fontSize: 12
      },
      axisPointer: {
        type: "line",
        lineStyle: {
          color: "rgba(67, 145, 250, 0.5)",
          width: 1,
          type: "dashed"
        }
      },
      formatter: (params: any) => {
        const p = Array.isArray(params) ? params[0] : params;
        const data = p.data;
        const val =
          typeof data === "object" && data !== null && !Array.isArray(data)
            ? (data as Record<string, unknown>).value ?? (data as Record<string, unknown>).runningInstance
            : Array.isArray(p.value)
              ? p.value[1]
              : p.value;
        const xVal =
          typeof data === "object" && data !== null && !Array.isArray(data)
            ? (data as Record<string, unknown>).time
            : p.axisValue;
        const num = Number(val);
        const displayVal = Number.isInteger(num) ? num : num.toFixed(1);
        return `<span style="color:#94b8e0;font-size:11px">${xVal}</span><br/><span style="font-weight:600;font-size:13px">${displayVal}</span>`;
      }
    },
    grid: {
      show: false,
      borderWidth: 0,
      top: 8,
      bottom: 30,
      left: 34,
      right: 8
    },
    xAxis: {
      type: "category",
      show: true,
      axisLabel: {
        fontSize: 10,
        color: "rgba(160, 180, 210, 0.7)",
        margin: 4
      },
      axisLine: { show: true, lineStyle: { color: "rgba(100, 130, 180, 0.2)" } },
      axisTick: { show: false }
    },
    yAxis: {
      type: "value",
      min: 0,
      max: 100,
      show: true,
      minInterval: 1,
      axisLabel: {
        formatter: "{value}",
        fontSize: 10,
        color: "rgba(160, 180, 210, 0.7)",
        margin: 4
      },
      splitLine: {
        show: true,
        lineStyle: {
          color: "rgba(100, 130, 180, 0.12)",
          type: "dashed",
          width: 1
        }
      },
      axisLine: { show: false },
      axisTick: { show: false }
    },
    series: [
      {
        type: "line",
        smooth: 0.6,
        smoothMonotone: "x",
        showSymbol: false,
        lineStyle: {
          color: "rgba(67, 145, 250, 0.95)",
          width: 1.5,
          shadowColor: "rgba(67, 145, 250, 0.3)",
          shadowBlur: 4
        },
        areaStyle: {
          color: verticalGradient([
            { offset: 0, color: "rgba(67, 145, 250, 0.55)" },
            { offset: 0.6, color: "rgba(40, 100, 210, 0.15)" },
            { offset: 1, color: "rgba(17, 60, 150, 0)" }
          ])
        }
      }
    ]
  };
}

function getSimpleChartDefaultOption(): EChartsOption {
  return {
    tooltip: {
      trigger: "axis",
      backgroundColor: "rgba(20, 24, 35, 0.85)",
      borderColor: "rgba(67, 145, 250, 0.3)",
      borderWidth: 1,
      padding: [6, 10],
      textStyle: {
        color: "#e0e6f0",
        fontSize: 12
      },
      axisPointer: {
        type: "line",
        lineStyle: {
          color: "rgba(67, 145, 250, 0.5)",
          width: 1,
          type: "dashed"
        }
      },
      formatter: (params: any) => {
        const p = Array.isArray(params) ? params[0] : params;
        const data = p.data;
        const val =
          typeof data === "object" && data !== null && !Array.isArray(data)
            ? data.value
            : Array.isArray(p.value)
              ? p.value[1]
              : p.value;
        const xVal =
          typeof data === "object" && data !== null && !Array.isArray(data)
            ? data.time
            : p.axisValue;
        return `<span style="color:#94b8e0;font-size:11px">#${xVal}</span><br/><span style="font-weight:600;font-size:13px">${Number(val).toFixed(1)}<span style="font-size:11px;font-weight:400;margin-left:1px">%</span></span>`;
      }
    },
    grid: {
      show: false,
      borderWidth: 0,
      top: 6,
      bottom: 4,
      left: 34,
      right: 6
    },
    xAxis: { type: "category", show: false },
    yAxis: {
      type: "value",
      min: 0,
      max: 100,
      show: true,
      interval: 50,
      axisLabel: {
        formatter: "{value}%",
        fontSize: 10,
        color: "rgba(160, 180, 210, 0.7)",
        margin: 4
      },
      splitLine: {
        show: true,
        lineStyle: {
          color: "rgba(100, 130, 180, 0.12)",
          type: "dashed",
          width: 1
        }
      },
      axisLine: { show: false },
      axisTick: { show: false }
    },
    series: [
      {
        type: "line",
        smooth: 0.6,
        smoothMonotone: "x",
        showSymbol: false,
        lineStyle: {
          color: "rgba(67, 145, 250, 0.95)",
          width: 1.5,
          shadowColor: "rgba(67, 145, 250, 0.3)",
          shadowBlur: 4
        },
        areaStyle: {
          color: verticalGradient([
            {
              offset: 0,
              color: "rgba(67, 145, 250, 0.55)"
            },
            {
              offset: 0.6,
              color: "rgba(40, 100, 210, 0.15)"
            },
            {
              offset: 1,
              color: "rgba(17, 60, 150, 0)"
            }
          ])
        }
      }
    ]
  };
}
