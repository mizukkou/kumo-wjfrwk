// 学年の共有設定：アンカー（ある年度の学年）を置き、毎年4月1日に自動で繰り上げる
window.FamilyGrade = (function () {
  var KEY = 'family_grade_v1';
  function load() {
    try { var v = JSON.parse(localStorage.getItem(KEY)); if (v && v.grade && v.year) return v; } catch (e) {}
    return { grade: 5, year: 2026 };
  }
  function schoolYear(d) { d = d || new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; }
  function current() {
    var a = load();
    var g = a.grade + (schoolYear() - a.year);
    return Math.max(1, Math.min(9, g));
  }
  function set(g) {
    try { localStorage.setItem(KEY, JSON.stringify({ grade: g, year: schoolYear() })); } catch (e) {}
    return current();
  }
  return { current: current, set: set, schoolYear: schoolYear };
})();
