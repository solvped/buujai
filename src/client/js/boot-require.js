require.config({
  baseUrl: '/js',
  paths: {
    handlebars: '/vendor/handlebars.min',
    bootstrap: '/vendor/bootstrap.bundle.min',
    text: '/vendor/text',
    hbs: 'util/hbs',
    templates: '../templates',
    chart: '/vendor/chart.umd',
  },
});
require(['main'], function (main) {
  main.start();
});
