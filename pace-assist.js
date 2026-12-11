(() => {
  "use strict";

  const presets = {
    midship: [
      { value: "3.5", label: "浅绿 + 粉色 · 超速齿", ratio: 3.5, note: "MS / MA / ME · G21 浅绿 / G22 粉色 · 实际 3.500:1" },
      { value: "3.667", label: "黄色 + 粉色 · 高速 EX", ratio: 3.667, note: "MS / MA / ME · G23 黄色 / G22 粉色 · 标称 3.7:1 · 实际 3.667:1" },
      { value: "4.05", label: "蓝色 + 橙色 · 高速齿", ratio: 4.05, note: "MS / MA / ME · G19 蓝色 / G20 橙色 · 标称 4:1 · 实际 4.050:1" },
    ],
    single: [
      { value: "3.545", label: "浅蓝 + 黄色 · 超速齿", ratio: 3.545, note: "单轴 · G17 浅蓝 / G18 黄色 · 标称 3.5:1 · 实际 3.545:1" },
      { value: "3.714", label: "绿色 + 黄色 · 高速 EX", ratio: 3.714, note: "单轴 · G24 绿色 / G18 黄色 · 标称 3.7:1 · 实际 3.714:1" },
      { value: "4.025", label: "黑色 + 浅棕 · 高速齿", ratio: 4.025, note: "单轴 · G14 黑色 / G11 浅棕 · 标称 4:1 · 实际 4.025:1" },
      { value: "4.2", label: "红色 + 浅棕 · 高速齿", ratio: 4.2, note: "单轴 · G9 红色 / G11 浅棕 · 标称 4.2:1 · 实际 4.200:1" },
      { value: "5", label: "蓝色 + 浅绿 · 标准齿", ratio: 5, note: "单轴 · G10 蓝色 / G6 浅绿 · 标称 5:1 · 实际 5.000:1" },
    ],
  };
  let driveType = "midship";
  const rpm = document.getElementById("paceMotorRpm");
  const preset = document.getElementById("paceGearPreset");
  const ratio = document.getElementById("paceActualRatio");
  const diameter = document.getElementById("paceTireDiameter");
  const note = document.getElementById("paceGearNote");
  const speed = document.getElementById("paceSpeedResult");
  const wheelRpm = document.getElementById("paceWheelRpmResult");
  const distance = document.getElementById("paceDistanceResult");
  const resultCards = [...document.querySelectorAll(".pace-result-card")];
  const referenceCards = [...document.querySelectorAll(".pace-reference-card")];

  function format(value, digits = 3) {
    return Number(value).toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function fillPresets() {
    const current = ratio.value;
    preset.replaceChildren(...presets[driveType].map((item) => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      return option;
    }));
    const selected = presets[driveType].find((item) => item.value === current) || presets[driveType][0];
    preset.value = selected.value;
    ratio.value = selected.value;
    note.innerHTML = `<span class="pace-note-led"></span><span>${selected.note}</span>`;
  }

  function calculate() {
    const motorRpm = Number(rpm.value);
    const gearRatio = Number(ratio.value);
    const tire = Number(diameter.value);
    const valid = [motorRpm, gearRatio, tire].every((value) => Number.isFinite(value) && value > 0);
    if (!valid) {
      [speed, wheelRpm, distance].forEach((element) => { element.textContent = "—"; });
      return;
    }
    const wheel = motorRpm / gearRatio;
    const metersPerMinute = wheel * Math.PI * tire / 1000;
    const kmh = metersPerMinute * 60 / 1000;
    speed.textContent = format(kmh);
    wheelRpm.textContent = format(wheel, 0);
    distance.textContent = format(metersPerMinute, 1);
    resultCards.forEach((card) => {
      card.classList.remove("is-updated");
      requestAnimationFrame(() => card.classList.add("is-updated"));
    });
    referenceCards.forEach((card) => {
      const cardRatio = Number(card.dataset.referenceRatio);
      card.classList.toggle("is-selected", Math.abs(cardRatio - gearRatio) < 0.012);
    });
  }

  function setDriveType(next) {
    driveType = next;
    document.querySelectorAll(".drive-type-button").forEach((button) => {
      const active = button.dataset.driveType === next;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    fillPresets();
    calculate();
  }

  document.querySelectorAll(".drive-type-button").forEach((button) => button.addEventListener("click", () => setDriveType(button.dataset.driveType)));
  preset.addEventListener("change", () => {
    ratio.value = preset.value;
    fillPresets();
    calculate();
  });
  ratio.addEventListener("input", () => {
    const selected = presets[driveType].find((item) => Math.abs(item.ratio - Number(ratio.value)) < 0.012);
    if (selected) preset.value = selected.value;
    note.innerHTML = `<span class="pace-note-led"></span><span>手动输入实际齿比 · ${Number(ratio.value || 0).toFixed(3)}:1</span>`;
    calculate();
  });
  [rpm, diameter].forEach((input) => input.addEventListener("input", calculate));
  document.querySelectorAll(".pace-reference-card").forEach((card) => card.addEventListener("click", () => {
    const targetRatio = Number(card.dataset.referenceRatio);
    const matchMid = presets.midship.find((item) => Math.abs(item.ratio - targetRatio) < 0.012);
    const matchSingle = presets.single.find((item) => Math.abs(item.ratio - targetRatio) < 0.012);
    if (!matchMid && matchSingle && driveType !== "single") {
      setDriveType("single");
    } else if (matchMid && !matchSingle && driveType !== "midship") {
      setDriveType("midship");
    }
    ratio.value = card.dataset.referenceRatio;
    const selected = presets[driveType].find((item) => Math.abs(item.ratio - Number(ratio.value)) < 0.012);
    if (selected) {
      preset.value = selected.value;
      note.innerHTML = `<span class="pace-note-led"></span><span>${selected.note}</span>`;
    } else {
      note.innerHTML = `<span class="pace-note-led"></span><span>速查实际齿比 · ${Number(ratio.value || 0).toFixed(3)}:1</span>`;
    }
    calculate();
    document.querySelector(".pace-calculator-card").scrollIntoView({ behavior: "smooth", block: "start" });
  }));

  fillPresets();
  calculate();
})();
