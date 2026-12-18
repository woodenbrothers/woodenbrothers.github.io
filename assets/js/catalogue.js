/* =====================================================================
   Wooden Brothers — catalogue (page « Nos créations » et pages collection)
   Les grilles et les filtres sont pré-rendus par scripts/build.py ; ce script
   ajoute le filtrage instantané (collection + bois), le tri et la navigation
   sans rechargement. Adresse partageable : /produits?bois=pin,
   /collections/animaux/?bois=paulownia.
   ===================================================================== */
(function () {
  'use strict';
  var WB = window.WB;
  var $ = WB.$, $$ = WB.$$, esc = WB.esc;

  var grid = $('#catalogue-grid');
  var chips = $('#chips');
  var sortSel = $('#sort');
  var count = $('#results-count');
  var empty = $('#empty-state');
  var heading = $('#catalogue-title');
  var woodBox = $('#wood-filter');
  if (!grid || !chips) return;

  // Anciens liens ?filter=… (encore indexés) -> collections actuelles
  var LEGACY = { 'dessous-plats': 'dessous-de-plat', 'dessous-verre': 'all' };

  function filterFromLocation() {
    var m = /^\/collections\/([a-z0-9-]+)\/?$/.exec(location.pathname);
    if (m) return m[1];
    var q = new URLSearchParams(location.search).get('filter');
    if (q) return LEGACY[q] || q;
    return 'all';
  }
  function woodFromLocation() { return new URLSearchParams(location.search).get('bois') || ''; }

  var filter = filterFromLocation();
  var wood = woodFromLocation();
  var sort = 'recent';

  WB.catalogue().then(function (data) {
    var virtual = {};
    (data.collections_virtuelles || []).forEach(function (c) { virtual[c.slug] = c; });
    var known = {};
    $$('[data-filter]', chips).forEach(function (c) {
      known[c.getAttribute('data-filter')] = c;
      c.setAttribute('data-href', c.getAttribute('href'));        // adresse de la collection, sans le filtre bois
      var cc = c.querySelector('.chip__count');
      if (cc) c.setAttribute('data-count', cc.textContent);        // nombre de créations de la collection, tous bois
    });
    if (!known[filter]) filter = 'all';
    function validWood(w) { return w && WB.wood({ wood: w }, data) ? w : ''; }
    var urlWood = wood;
    wood = validWood(wood);
    var emptyHTML = empty ? empty.innerHTML : '';

    function inFilter(p, f) {
      if (f === 'all') return true;
      if (virtual[f]) return p.kind === virtual[f].kind;
      return p.category === f;
    }
    function inCollection(p) { return inFilter(p, filter); }
    function hrefFor(chip) {
      return (chip ? chip.getAttribute('data-href') : '/produits') + (wood ? '?bois=' + encodeURIComponent(wood) : '');
    }

    function apply(push, scroll, retitle) {
      var inCol = data.products.filter(inCollection);
      var list = inCol.filter(function (p) { return !wood || p.wood === wood; });
      if (sort === 'price-asc') list.sort(function (a, b) { return a.price - b.price; });
      else if (sort === 'price-desc') list.sort(function (a, b) { return b.price - a.price; });
      else if (sort === 'name') list.sort(function (a, b) { return (a.short_title || a.title).localeCompare(b.short_title || b.title, 'fr'); });

      var prerendered = grid.getAttribute('data-prerendered');
      if (!(prerendered === filter && !wood && sort === 'recent' && grid.querySelector('.product-card'))) {
        grid.innerHTML = list.map(function (p, i) { return WB.productCard(p, data, { reveal: true, eager: i < 6 }); }).join('');
        grid.setAttribute('data-prerendered', sort === 'recent' && !wood ? filter : '');
        WB.observe(grid);
      }
      var w = wood ? WB.wood({ wood: wood }, data) : null;
      if (empty) {
        empty.hidden = list.length > 0;
        if (!list.length && w) {
          var none = !data.products.some(function (p) { return p.wood === wood; });
          var page = WB.woodPage(w);
          empty.innerHTML = '<h3>' + esc('Aucune création en ' + w.bois + (filter === 'all' || none ? '' : ' dans cette collection') + ' pour le moment') + '</h3>' +
            (none && w.empty ? '<p>' + esc(w.empty) + '</p>' : '') +
            '<p class="empty-state__actions"><button type="button" class="btn btn--secondary" data-wood-reset>Voir tous les bois</button>' +
            (page ? '<a class="btn btn--secondary" href="' + esc(page) + '">' + esc(w.more || 'Découvrir ce bois') + '</a>' : '') + '</p>';
        } else if (empty.innerHTML !== emptyHTML) {
          empty.innerHTML = emptyHTML;
        }
      }
      if (count) count.textContent = WB.plural(list.length, 'création', 'créations');

      var chip = known[filter];
      $$('[data-filter]', chips).forEach(function (c) {
        var active = c === chip;
        c.classList.toggle('is-active', active);
        c.setAttribute('aria-current', active ? 'page' : 'false');
        c.setAttribute('href', hrefFor(c));                        // ouvrir dans un onglet garde le bois choisi
        var cc = c.querySelector('.chip__count');                  // nombre de créations de la collection dans le bois choisi
        if (cc) {
          var f = c.getAttribute('data-filter');
          cc.textContent = wood ? String(data.products.filter(function (p) { return p.wood === wood && inFilter(p, f); }).length)
            : c.getAttribute('data-count');
        }
      });
      if (woodBox) {
        var present = 0;
        $$('[data-wood]', woodBox).forEach(function (b) {
          var k = b.getAttribute('data-wood');
          var active = k === wood;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
          var n = k ? inCol.filter(function (p) { return p.wood === k; }).length : inCol.length;
          if (k && n) present++;
          b.hidden = !!k && !n && !active;                          // bois absent de cette collection : pas proposé (sauf lien ?bois=)
          var c = b.querySelector('.chip__count');
          if (c) c.textContent = String(n);
        });
        woodBox.hidden = !wood && present < 2;                      // moins de deux bois dans la collection : filtre inutile
      }
      var name = filter === 'all' ? 'Toutes nos créations' : (chip ? chip.firstChild.textContent.trim() : filter);
      if (heading) heading.textContent = name + (w ? ' · ' + w.name : '');
      if (push) history.pushState({ filter: filter, wood: wood }, '', hrefFor(chip));
      if (push || retitle) {
        document.title = (filter === 'all' ? 'Nos créations en ' + (w ? w.bois : 'bois') : name + (w ? ' · ' + w.name : '') + ' – Créations en bois') + ' | Wooden Brothers';
      }
      if (scroll) {
        var top = grid.getBoundingClientRect().top + window.scrollY - 150;
        if (window.scrollY > top) window.scrollTo({ top: top, behavior: 'smooth' });
      }
    }

    chips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      filter = b.getAttribute('data-filter');
      apply(true, true);
    });
    if (woodBox) {
      woodBox.addEventListener('click', function (e) {
        var b = e.target.closest('[data-wood]');
        if (!b) return;
        wood = validWood(b.getAttribute('data-wood'));
        apply(true, false);
      });
    }
    if (empty) {
      empty.addEventListener('click', function (e) {
        if (!e.target.closest('[data-wood-reset]')) return;
        wood = '';
        apply(true, false);
      });
    }
    if (sortSel) sortSel.addEventListener('change', function () { sort = sortSel.value; apply(false, false); });
    window.addEventListener('popstate', function () {
      filter = filterFromLocation();
      if (!known[filter]) filter = 'all';
      wood = validWood(woodFromLocation());
      apply(false, false, true);
    });

    // Ancien lien ?filter=… ou bois inconnu : on affiche la sélection et on remplace l'URL par l'adresse propre
    if (/[?&]filter=/.test(location.search) || urlWood !== wood) {
      history.replaceState({ filter: filter, wood: wood }, '', hrefFor(known[filter]) + location.hash);
    }
    apply(false, false, !!wood);
  }).catch(function (err) {
    console.error(err);
  });
})();
