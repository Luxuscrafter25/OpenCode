"use strict";

(function () {
  function populateColumns(select, columns) {
    select.innerHTML = "";
    for (const column of columns) {
      const option = document.createElement("option");
      option.value = column;
      option.textContent = column;
      select.appendChild(option);
    }
  }

  function readFilterState() {
    return {
      search: document.getElementById("search-input").value,
      column: document.getElementById("column-select").value,
      value: document.getElementById("value-filter").value,
    };
  }

  window.DataFilters = { populateColumns, readFilterState };
})();
