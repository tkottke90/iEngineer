import{i as d,a as n,b}from"./lit-element-De-BZKnp.js";import{t as h,n as c,a as u}from"./theme-styles-8LjLTjjR.js";var v=Object.defineProperty,x=Object.getOwnPropertyDescriptor,i=(p,o,s,t)=>{for(var r=t>1?void 0:t?x(o,s):o,l=p.length-1,a;l>=0;l--)(a=p[l])&&(r=(t?a(o,s,r):a(r))||r);return t&&r&&v(o,s,r),r};let e=class extends n{constructor(){super(...arguments),this.pressed=!1,this.label=""}render(){return b`<button class="ctrl" aria-pressed=${String(this.pressed)} aria-label=${this.label}>
      <slot></slot>
    </button>`}};e.styles=[h,d`
      :host {
        display: inline-block;
      }
      .ctrl {
        display: inline-grid;
        place-items: center;
        width: 64px;
        height: 56px;
        padding: 0;
        border: 3px solid var(--color-border-hi);
        border-radius: var(--radius-theme-sm);
        background: linear-gradient(180deg, var(--color-surface-raised), var(--color-surface));
        color: var(--color-text-muted);
        cursor: pointer;
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.06),
          0 3px 6px rgba(0, 0, 0, 0.5);
      }
      ::slotted(svg) {
        width: 30px;
        height: 30px;
      }
      .ctrl:hover {
        border-color: var(--color-text-muted);
        color: var(--color-text);
      }
      .ctrl[aria-pressed="true"] {
        border-color: var(--color-brand-500);
        color: var(--color-brand-500);
        box-shadow: 0 0 10px rgb(163 206 66 / 0.25);
      }
      .ctrl:focus-visible {
        outline: 2px solid var(--color-brand-500);
        outline-offset: 3px;
      }
    `];i([c({type:Boolean})],e.prototype,"pressed",2);i([c({type:String})],e.prototype,"label",2);e=i([u("theme-transport-control")],e);
