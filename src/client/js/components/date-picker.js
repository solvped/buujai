/**
 * Custom themed date picker component (018).
 *
 * Attaches to the `.app-date-field` markup inside `transaction-edit-modal.hbs`.
 * `#edit-occurred-on` remains the source of truth (`YYYY-MM-DD`); day/Today/Clear
 * choices write the input and dispatch bubbling `input` and `change` events.
 */
define(['../util/calendar', '../util/money'], function (calendar, money) {
  'use strict';

  var MIN_YEAR = 1900;
  var MAX_YEAR = 2200;
  var YEAR_SPAN = 10;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function setSelectOptions(select, items, selectedValue) {
    if (!select) return;
    var wanted = String(selectedValue);
    select.innerHTML = items
      .map(function (item) {
        var value = String(item.value);
        var selected = value === wanted ? ' selected' : '';
        return (
          '<option value="' + escapeHtml(value) + '"' + selected + '>' + escapeHtml(item.label) + '</option>'
        );
      })
      .join('');
    select.value = wanted;
    Array.prototype.forEach.call(select.querySelectorAll('option'), function (option) {
      var selected = option.value === wanted;
      option.selected = selected;
      if (selected) option.setAttribute('selected', 'selected');
      else option.removeAttribute('selected');
    });
  }

  /**
   * Attach the date picker to a container holding the date field markup.
   * @param {HTMLElement} root modal root or `.app-date-field`
   * @returns {{open: Function, close: Function, destroy: Function}|null}
   */
  function attach(root) {
    if (!root) return null;
    var field = root.classList && root.classList.contains('app-date-field')
      ? root
      : root.querySelector('.app-date-field') || root;
    var input = field.querySelector('#edit-occurred-on');
    var toggle = field.querySelector('#edit-occurred-on-toggle');
    var panel = field.querySelector('#edit-occurred-on-panel');
    if (!input || !toggle || !panel) return null;
    var prev = field.querySelector('#edit-occurred-on-prev');
    var next = field.querySelector('#edit-occurred-on-next');
    var monthSelect = field.querySelector('#edit-occurred-on-month');
    var yearSelect = field.querySelector('#edit-occurred-on-year');
    var grid = field.querySelector('#edit-occurred-on-grid');
    var todayButton = field.querySelector('#edit-occurred-on-today');
    var clearButton = field.querySelector('#edit-occurred-on-clear');

    var isOpen = false;
    var viewYear = 2000;
    var viewMonth = 1;

    function dispatchInputEvents() {
      var EventCtor = typeof window !== 'undefined' && window.Event ? window.Event : Event;
      input.dispatchEvent(new EventCtor('input', { bubbles: true }));
      input.dispatchEvent(new EventCtor('change', { bubbles: true }));
    }

    function syncExpanded() {
      var value = isOpen ? 'true' : 'false';
      toggle.setAttribute('aria-expanded', value);
      input.setAttribute('aria-expanded', value);
    }

    function close() {
      isOpen = false;
      panel.hidden = true;
      panel.setAttribute('hidden', 'hidden');
      syncExpanded();
    }

    function chooseDate(date) {
      input.value = date;
      dispatchInputEvents();
      close();
      if (typeof input.focus === 'function') {
        try {
          input.focus();
        } catch (err) {
          /* best effort */
        }
      }
    }

    function renderGrid() {
      if (!grid) return;
      var today = calendar.todayIso();
      var todayParts = calendar.parseIsoDate(today);
      var parsedValue = calendar.parseIsoDate(input.value);
      var selectedDate = parsedValue
        ? calendar.formatIsoDate(parsedValue.year, parsedValue.month, parsedValue.day)
        : null;
      var monthLabel = money.formatMonthLabel(viewMonth);
      var view = calendar.monthGrid(viewYear, viewMonth);
      var html = '';
      for (var i = 0; i < view.leadingBlanks; i++) {
        html += '<span class="app-date-blank" aria-hidden="true"></span>';
      }
      view.days.forEach(function (entry) {
        var isSelected = selectedDate === entry.date;
        var isToday = today === entry.date;
        var classes = 'app-date-day' + (isToday ? ' today' : '') + (isSelected ? ' selected' : '');
        var ariaLabel = entry.day + ' ' + monthLabel + ' ' + viewYear;
        html +=
          '<button type="button" class="' +
          classes +
          '" data-date="' +
          entry.date +
          '" aria-label="' +
          escapeHtml(ariaLabel) +
          '" aria-pressed="' +
          (isSelected ? 'true' : 'false') +
          '"' +
          (isToday ? ' aria-current="date"' : '') +
          '>' +
          entry.day +
          '</button>';
      });
      grid.innerHTML = html;
      Array.prototype.forEach.call(grid.querySelectorAll('.app-date-day[data-date]'), function (button) {
        button.addEventListener('click', function () {
          chooseDate(button.getAttribute('data-date'));
        });
      });
      void todayParts;
    }

    function render() {
      var today = calendar.todayIso();
      var todayParts = calendar.parseIsoDate(today) || { year: viewYear, month: viewMonth, day: 1 };
      var monthItems = [];
      for (var m = 1; m <= 12; m++) {
        monthItems.push({ value: m, label: money.formatMonthShortLabel(m) });
      }
      setSelectOptions(monthSelect, monthItems, viewMonth);

      var minYear = Math.max(MIN_YEAR, Math.min(viewYear, todayParts.year) - YEAR_SPAN);
      var maxYear = Math.min(MAX_YEAR, Math.max(viewYear, todayParts.year) + YEAR_SPAN);
      var yearItems = [];
      for (var y = minYear; y <= maxYear; y++) {
        yearItems.push({ value: y, label: String(y) });
      }
      if (!yearItems.some(function (item) { return item.value === viewYear; })) {
        yearItems.push({ value: viewYear, label: String(viewYear) });
        yearItems.sort(function (a, b) { return a.value - b.value; });
      }
      setSelectOptions(yearSelect, yearItems, viewYear);

      renderGrid();
      syncExpanded();
    }

    function open() {
      var today = calendar.todayIso();
      var todayParts = calendar.parseIsoDate(today) || { year: 2000, month: 1, day: 1 };
      var parsed = calendar.parseIsoDate(input.value);
      if (parsed) {
        viewYear = parsed.year;
        viewMonth = parsed.month;
      } else {
        viewYear = todayParts.year;
        viewMonth = todayParts.month;
      }
      isOpen = true;
      panel.hidden = false;
      panel.removeAttribute('hidden');
      render();
    }

    function toggleOpen() {
      if (isOpen) close();
      else open();
    }

    function onInputClick() {
      if (!isOpen) open();
      else render();
    }

    function onToggleClick() {
      toggleOpen();
    }

    function onToggleKeydown(event) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        toggleOpen();
      }
    }

    function onPrevClick() {
      var target = calendar.addMonths(viewYear, viewMonth, -1);
      viewYear = target.year;
      viewMonth = target.month;
      render();
    }

    function onNextClick() {
      var target = calendar.addMonths(viewYear, viewMonth, 1);
      viewYear = target.year;
      viewMonth = target.month;
      render();
    }

    function onMonthChange() {
      var month = Number(monthSelect.value);
      if (!Number.isInteger(month) || month < 1 || month > 12) return;
      viewMonth = month;
      render();
    }

    function onYearChange() {
      var year = Number(yearSelect.value);
      if (!Number.isInteger(year)) return;
      viewYear = year;
      render();
    }

    function onTodayClick() {
      chooseDate(calendar.todayIso());
    }

    function onClearClick() {
      input.value = '';
      dispatchInputEvents();
      close();
      if (typeof input.focus === 'function') {
        try {
          input.focus();
        } catch (err) {
          /* best effort */
        }
      }
    }

    function onDocumentClick(event) {
      if (!isOpen) return;
      var target = event && event.target ? event.target : null;
      if (target && field.contains(target)) return;
      close();
    }

    function onDocumentKeydown(event) {
      if (!isOpen) return;
      if (event && event.key === 'Escape') {
        close();
      }
    }

    input.addEventListener('click', onInputClick);
    toggle.addEventListener('click', onToggleClick);
    toggle.addEventListener('keydown', onToggleKeydown);
    if (prev) prev.addEventListener('click', onPrevClick);
    if (next) next.addEventListener('click', onNextClick);
    if (monthSelect) monthSelect.addEventListener('change', onMonthChange);
    if (yearSelect) yearSelect.addEventListener('change', onYearChange);
    if (todayButton) todayButton.addEventListener('click', onTodayClick);
    if (clearButton) clearButton.addEventListener('click', onClearClick);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('click', onDocumentClick);
      document.addEventListener('keydown', onDocumentKeydown);
    }

    panel.hidden = true;
    panel.setAttribute('hidden', 'hidden');
    syncExpanded();

    function destroy() {
      close();
      input.removeEventListener('click', onInputClick);
      toggle.removeEventListener('click', onToggleClick);
      toggle.removeEventListener('keydown', onToggleKeydown);
      if (prev) prev.removeEventListener('click', onPrevClick);
      if (next) next.removeEventListener('click', onNextClick);
      if (monthSelect) monthSelect.removeEventListener('change', onMonthChange);
      if (yearSelect) yearSelect.removeEventListener('change', onYearChange);
      if (todayButton) todayButton.removeEventListener('click', onTodayClick);
      if (clearButton) clearButton.removeEventListener('click', onClearClick);
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('click', onDocumentClick);
        document.removeEventListener('keydown', onDocumentKeydown);
      }
    }

    return { open: open, close: close, destroy: destroy };
  }

  return { attach: attach };
});
