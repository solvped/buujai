/**
 * "Re-apply to all transactions" dialog: dry-run diff, then apply.
 */
define([
  '../api',
  'bootstrap',
  'hbs!templates/reapply-dialog',
  'hbs!templates/rule-simulate-panel',
  'hbs!templates/partials/diff-summary',
], function (api, bootstrap, dialogTpl, panelTpl) {
  'use strict';

  /**
   * @param {{container: HTMLElement, onApplied?: Function}} opts
   */
  function open(opts) {
    var container = opts.container;
    container.innerHTML = dialogTpl({});
    var modalEl = container.firstElementChild;
    var modal = new bootstrap.Modal(modalEl);
    modalEl.addEventListener('hidden.bs.modal', function () {
      container.innerHTML = '';
    });

    var bodyEl = modalEl.querySelector('#reapply-body');
    var confirm = modalEl.querySelector('#reapply-confirm');

    function render(state) {
      bodyEl.innerHTML = panelTpl(state);
      confirm.disabled = !state.summary || !!state.busy;
    }

    render({ busy: true });
    api.tags
      .reapply({ dryRun: true })
      .then(function (summary) {
        render({ summary: summary });
      })
      .catch(function (err) {
        render({ error: { message: err.message } });
      });

    confirm.addEventListener('click', function () {
      render({ busy: true });
      api.tags
        .reapply({ dryRun: false })
        .then(function (summary) {
          modal.hide();
          if (opts.onApplied) opts.onApplied(summary);
        })
        .catch(function (err) {
          render({ error: { message: err.message } });
        });
    });

    modal.show();
  }

  return { open: open };
});
