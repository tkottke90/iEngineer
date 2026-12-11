import{i as b,b as d}from"./lit-element-De-BZKnp.js";import{n as l,t as p,a as v}from"./theme-styles-8LjLTjjR.js";import{o as u}from"./if-defined-DT9AlIaG.js";import{F as h}from"./form-control-BXHqlGC4.js";var m=Object.defineProperty,y=(o,e,a,s)=>{for(var r=void 0,t=o.length-1,n;t>=0;t--)(n=o[t])&&(r=n(e,a,r)||r);return r&&m(e,a,r),r};class f extends h{constructor(){super(),this.type="button",this.handleClick=()=>{if(this.isDisabled)return;const e=this.form;e&&(this.type==="submit"?e.requestSubmit():this.type==="reset"&&e.reset())},this.addEventListener("click",this.handleClick)}formValue(){return null}restoreDefault(){}}y([l({type:String,reflect:!0})],f.prototype,"type");var g=Object.defineProperty,x=Object.getOwnPropertyDescriptor,c=(o,e,a,s)=>{for(var r=s>1?void 0:s?x(e,a):e,t=o.length-1,n;t>=0;t--)(n=o[t])&&(r=(s?n(e,a,r):n(r))||r);return s&&r&&g(e,a,r),r};const _={primary:"btn-primary",secondary:"btn-secondary",ghost:"btn-ghost"};let i=class extends f{constructor(){super(...arguments),this.label="Click me",this.variant="primary"}render(){return d`<button
      aria-label=${u(this.accessibleName)}
      ?disabled=${this.isDisabled}
      class="btn ${_[this.variant]}"
    >
      <slot>${this.label}</slot>
    </button>`}};i.styles=[p,b`
      :host {
        display: inline-block;
      }
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5em;
        border: 3px solid var(--color-void);
        border-radius: var(--radius-theme);
        padding: 0.5rem 1.25rem;
        font-family: var(--font-sans);
        font-size: 0.875rem;
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        cursor: pointer;
        color: var(--ink);
        background: linear-gradient(180deg, var(--face-hi), var(--face) 45%, var(--face-lo));
        box-shadow:
          inset 0 2px 0 rgba(255, 255, 255, 0.28),
          inset 0 -3px 0 rgba(0, 0, 0, 0.3),
          0 3px 0 var(--color-void),
          0 6px 10px rgba(0, 0, 0, 0.5);
        transition:
          transform 0.06s ease,
          filter 0.15s ease;
      }
      .btn:hover {
        filter: brightness(1.12);
      }
      .btn:active {
        transform: translateY(2px);
        box-shadow:
          inset 0 2px 0 rgba(255, 255, 255, 0.2),
          inset 0 -2px 0 rgba(0, 0, 0, 0.3),
          0 1px 0 var(--color-void);
      }
      .btn:focus-visible {
        outline: 2px solid var(--color-brand-500);
        outline-offset: 3px;
      }
      .btn-primary {
        --face-hi: var(--color-brand-400);
        --face: var(--color-brand-500);
        --face-lo: var(--color-brand-600);
        --ink: var(--color-brand-900);
      }
      .btn-secondary {
        --face-hi: var(--color-surface-raised);
        --face: var(--color-surface);
        --face-lo: var(--color-void);
        --ink: var(--color-brand-500);
        border-color: var(--color-brand-500);
      }
      .btn-ghost {
        --face-hi: transparent;
        --face: transparent;
        --face-lo: transparent;
        --ink: var(--color-brand-500);
        border-color: transparent;
        box-shadow: none;
      }
      .btn-ghost:hover {
        --face: var(--color-surface-raised);
      }
      .btn:disabled {
        cursor: not-allowed;
        filter: none;
        box-shadow: none;
        border-color: var(--color-border);
        --face-hi: var(--color-surface-alt);
        --face: var(--color-surface-alt);
        --face-lo: var(--color-surface-alt);
        --ink: var(--color-text-muted);
      }
    `];c([l({type:String})],i.prototype,"label",2);c([l({type:String,reflect:!0})],i.prototype,"variant",2);i=c([v("theme-button")],i);
