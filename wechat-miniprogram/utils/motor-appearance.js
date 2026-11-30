function motorAppearance(category, year) {
  const version = String(year || "").trim();
  const yearLabel = version.replace(/^jc\s*(\d{4})$/i, "JC $1").replace(/^tmac\s*(\d{4})$/i, "TMAC $1");
  return {
    motorCategoryLabel: String(category || "").trim() || "未分类",
    motorYearLabel: yearLabel,
  };
}

module.exports = { motorAppearance };
