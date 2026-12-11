import{i as u,a as f}from"./lit-element-De-BZKnp.js";import{t as h,n as d,a as v}from"./theme-styles-8LjLTjjR.js";import{i,u as b}from"./static-LLyo9YOw.js";import{p as g}from"./panel-frame-DjE1mFKy.js";var w=Object.defineProperty,$=Object.getOwnPropertyDescriptor,y=(t,r,o,s)=>{for(var e=s>1?void 0:s?$(r,o):r,l=t.length-1,a;l>=0;l--)(a=t[l])&&(e=(s?a(r,o,e):a(e))||e);return s&&e&&w(r,o,e),e};const m={div:i`div`,ol:i`ol`,ul:i`ul`};let n=class extends f{constructor(){super(...arguments),this.as="div"}render(){const t=m[this.as]??m.div;return b`<${t} class="panel"><slot></slot></${t}>`}};n.styles=[h,g,u`
      :host {
        display: block;
      }
      .panel {
        margin: 0;
        list-style: none;
      }
      /*
       * Lists keep their markers: numbers for ol, square bullets for ul. Each
       * theme-item's <li> sits in its own shadow root, but list numbering and
       * list-style inheritance follow the flat tree, so the markers come from here.
       */
      ol.panel {
        list-style: decimal;
        padding-left: calc(var(--cut) * 0.5 + 14px + 1.75rem);
      }
      ul.panel {
        list-style: square;
        padding-left: calc(var(--cut) * 0.5 + 14px + 1.75rem);
      }
    `];y([d({type:String})],n.prototype,"as",2);n=y([v("theme-container")],n);var O=Object.defineProperty,P=Object.getOwnPropertyDescriptor,_=(t,r,o,s)=>{for(var e=s>1?void 0:s?P(r,o):r,l=t.length-1,a;l>=0;l--)(a=t[l])&&(e=(s?a(r,o,e):a(e))||e);return s&&e&&O(r,o,e),e};const c={li:i`li`,div:i`div`};let p=class extends f{constructor(){super(...arguments),this.as="li"}render(){const t=c[this.as]??c.li;return b`<${t}
      class="row font-sans py-2 border-b border-border-lo text-text"
      ><slot></slot
    ></${t}>`}};p.styles=[h,u`
      :host {
        display: block;
      }
      :host(:last-child) .row {
        border-bottom-width: 0;
      }
      li::marker {
        color: var(--color-text-muted);
        font-family: var(--font-mono);
      }
    `];_([d({type:String})],p.prototype,"as",2);p=_([v("theme-item")],p);
