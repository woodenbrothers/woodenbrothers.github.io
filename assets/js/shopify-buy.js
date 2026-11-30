/* =====================================================================
   Wooden Brothers — boutons d'achat Shopify (pages création)
   Le panier et le paiement sont gérés par Shopify (paiement sur la page
   sécurisée de Shopify). Le site ne dépose aucun cookie : les cookies de
   statistiques que le script Shopify tente d'écrire (_shopify_y, _shopify_s…)
   sont ignorés, et ses envois de statistiques sont bloqués par la CSP.
   Le panier est mémorisé dans le navigateur (stockage local), ce qui est
   strictement nécessaire au service demandé.
   ===================================================================== */
(function () {
  'use strict';

  var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-shopify-product]'));
  if (!nodes.length) return;

  var SDK_URL = 'https://sdks.shopifycdn.com/buy-button/latest/buy-button-storefront.min.js';
  var DOMAIN_RE = /^[a-z0-9-]+\.myshopify\.com$/;
  var TOKEN_RE = /^[a-f0-9]{32}$/;
  var ID_RE = /^\d{6,20}$/;

  var domain = nodes[0].getAttribute('data-shopify-domain') || '';
  var token = nodes[0].getAttribute('data-shopify-token') || '';
  if (!DOMAIN_RE.test(domain) || !TOKEN_RE.test(token)) return;

  /* Aucun cookie sur woodenbrothers.fr : les écritures de cookies sont ignorées sur ces pages. */
  try {
    var cookieDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    if (cookieDesc && cookieDesc.get) {
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function () { return cookieDesc.get.call(document); },
        set: function () { /* ignoré */ }
      });
    }
  } catch (e) { /* navigateur ancien : sans effet */ }

  var GREEN = '#2F5B37';
  var GREEN_DARK = '#1B3A23';
  var FONT = '"DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  var button = {
    'font-family': FONT,
    'font-size': '16px',
    'font-weight': '600',
    'padding-top': '16px',
    'padding-bottom': '16px',
    'background-color': GREEN,
    'border-radius': '19px',
    ':hover': { 'background-color': GREEN_DARK },
    ':focus': { 'background-color': GREEN_DARK }
  };
  var MONEY = encodeURIComponent('{{amount_with_comma_separator}} €');

  var OPTIONS = {
    product: {
      iframe: true,
      buttonDestination: 'cart',
      styles: {
        product: { 'text-align': 'left', '@media (min-width: 601px)': { 'max-width': '100%', 'margin-left': '0', 'margin-bottom': '0' } },
        buttonWrapper: { 'margin-top': '0' },
        button: button
      },
      contents: { img: false, title: false, price: false },
      text: { button: 'Ajouter au panier', outOfStock: 'Épuisé', unavailable: 'Indisponible' }
    },
    modalProduct: {
      contents: { img: false, imgWithCarousel: true, button: false, buttonWithQuantity: true },
      styles: {
        product: { '@media (min-width: 601px)': { 'max-width': '100%', 'margin-left': '0px', 'margin-bottom': '0px' } },
        button: button
      },
      text: { button: 'Ajouter au panier', outOfStock: 'Épuisé', unavailable: 'Indisponible' }
    },
    cart: {
      contents: { note: true },
      styles: { button: button },
      text: {
        title: 'Votre panier',
        empty: 'Votre panier est vide.',
        button: 'Commander',
        total: 'Sous-total',
        notice: 'Frais de livraison calculés à l’étape suivante.',
        noteDescription: 'Message pour l’atelier (création sur mesure : Pokémon, texte ou visuel souhaité)',
        closeAccessibilityLabel: 'Fermer le panier'
      }
    },
    lineItem: {
      text: {
        quantityInputAccessibilityLabel: 'Quantité',
        quantityDecrementAccessibilityLabel: 'Retirer un exemplaire',
        quantityIncrementAccessibilityLabel: 'Ajouter un exemplaire'
      }
    },
    toggle: {
      styles: {
        toggle: { 'background-color': GREEN, ':hover': { 'background-color': GREEN_DARK }, ':focus': { 'background-color': GREEN_DARK } }
      },
      text: { title: 'panier', iframeAccessibilityLabel: 'Ouvrir le panier' }
    }
  };

  /* Repli sur Etsy (épuisé ou prix nul sur Shopify, ou Shopify injoignable) : prix et mentions Etsy */
  function useEtsy(node) {
    node.classList.add('is-soldout');
    var info = node.closest('.product-info');
    if (!info) return;
    info.classList.add('is-etsy-fallback');
    var price = info.querySelector('.product-info__price');
    var etsyPrice = node.getAttribute('data-etsy-price');
    if (price && etsyPrice) {
      price.textContent = etsyPrice + ' ';
      var small = document.createElement('small');
      small.textContent = node.getAttribute('data-etsy-shipping') || '';
      price.appendChild(small);
    }
  }

  function init() {
    if (!window.ShopifyBuy || !window.ShopifyBuy.UI) return;
    var client = window.ShopifyBuy.buildClient({ domain: domain, storefrontAccessToken: token });
    window.ShopifyBuy.UI.onReady(client).then(function (ui) {
      nodes.forEach(function (node) {
        var id = node.getAttribute('data-shopify-product') || '';
        if (!ID_RE.test(id)) return;
        var mount = null;
        /* Stock vérifié auprès de Shopify avant d'afficher le bouton : un article épuisé depuis la dernière
           mise à jour du site garde le lien Etsy au lieu d'un bouton « Épuisé ». */
        client.product.fetch('gid://shopify/Product/' + id).then(function (product) {
          if (!product) throw new Error('produit introuvable sur Shopify');
          var sellable = (product.variants || []).some(function (v) {
            var amount = parseFloat(v && v.price && (v.price.amount != null ? v.price.amount : v.price));
            return v && v.available !== false && amount > 0;
          });
          if (product.availableForSale === false || !sellable) { useEtsy(node); return null; }
          mount = document.createElement('div');
          mount.className = 'shopify-buy__mount';
          node.appendChild(mount);
          return Promise.resolve(ui.createComponent('product', { id: id, node: mount, moneyFormat: MONEY, options: OPTIONS }))
            .then(function () { node.classList.add('is-ready'); });
        }).catch(function (err) {
          if (window.console) console.warn('[shopify-buy] bouton indisponible :', err);
          if (mount) mount.remove();
          useEtsy(node);
        });
      });
    }).catch(function () { /* Shopify indisponible : le lien Etsy reste affiché */ });
  }

  var script = document.createElement('script');
  script.src = SDK_URL;
  script.async = true;
  script.onload = init;
  document.head.appendChild(script);
})();
