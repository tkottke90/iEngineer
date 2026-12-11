import{i as d,a as h,b as p}from"./lit-element-De-BZKnp.js";import{t as b,n as o,a as f}from"./theme-styles-8LjLTjjR.js";import{o as v}from"./if-defined-DT9AlIaG.js";var u=Object.defineProperty,g=Object.getOwnPropertyDescriptor,t=(a,s,l,i)=>{for(var r=i>1?void 0:i?g(s,l):s,c=a.length-1,n;c>=0;c--)(n=a[c])&&(r=(i?n(s,l,r):n(r))||r);return i&&r&&u(s,l,r),r};let e=class extends h{constructor(){super(...arguments),this.q=0,this.r=0,this.empty=!1,this.add=!1,this.selected=!1,this.step="",this.accessibleLabel=null}updated(){this.style.setProperty("--q",String(this.q)),this.style.setProperty("--r",String(this.r))}render(){const a=`hex ${this.empty?"empty":""} ${this.add?"add":""} ${this.selected?"selected":""}`;return p`<button class=${a} aria-label=${v(this.accessibleLabel??void 0)}>
      ${this.add?"+":p`<slot></slot>`}
      ${this.step?p`<span class="num">${this.step}</span>`:null}
    </button>`}};e.styles=[b,d`
      :host {
        --w: 88px;
        --h: calc(var(--w) * 0.866);
        position: absolute;
        left: calc(var(--q, 0) * 0.75 * var(--w));
        top: calc((var(--r, 0) + var(--q, 0) * 0.5) * var(--h));
        width: var(--w);
        height: var(--h);
        display: block;
      }
      .hex {
        position: relative;
        width: 100%;
        height: 100%;
        display: grid;
        place-items: center;
        padding: 0;
        border: 0;
        background: none;
        color: var(--color-text);
        font: inherit;
        cursor: pointer;
        isolation: isolate;
      }
      .hex::before,
      .hex::after {
        content: "";
        position: absolute;
        z-index: -1;
        clip-path: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%);
      }
      .hex::before {
        inset: 1px;
        background: linear-gradient(
          180deg,
          var(--color-border-hi),
          var(--color-border) 50%,
          var(--color-void)
        );
      }
      .hex::after {
        inset: 6px;
        background: radial-gradient(
          circle at 50% 40%,
          var(--color-surface-raised),
          var(--color-void) 75%
        );
      }
      .hex.empty::after {
        background:
          var(--background-image-socket) center / 38% no-repeat,
          radial-gradient(circle at 50% 40%, var(--color-surface-raised), var(--color-void) 75%);
      }
      .hex.add::after {
        background: radial-gradient(
          circle at 50% 40%,
          var(--color-border-hi),
          var(--color-surface-alt) 75%
        );
      }
      .hex.add {
        font-size: 1.625rem;
        font-weight: 700;
      }
      .hex.selected::before {
        background: linear-gradient(180deg, var(--color-brand-400), var(--color-brand-600));
      }
      .hex:hover::before {
        filter: brightness(1.25);
      }
      .hex:focus-visible {
        outline: 2px solid var(--color-brand-500);
        outline-offset: 3px;
      }
      .num {
        position: absolute;
        z-index: 1;
        right: 9%;
        bottom: 2%;
        font-family: var(--font-sans);
        font-size: 1.0625rem;
        font-weight: 700;
        color: var(--color-brand-500);
        text-shadow: 0 1px 2px #000;
      }
    `];t([o({type:Number})],e.prototype,"q",2);t([o({type:Number})],e.prototype,"r",2);t([o({type:Boolean,reflect:!0})],e.prototype,"empty",2);t([o({type:Boolean,reflect:!0})],e.prototype,"add",2);t([o({type:Boolean,reflect:!0})],e.prototype,"selected",2);t([o({type:String})],e.prototype,"step",2);t([o({attribute:"aria-label"})],e.prototype,"accessibleLabel",2);e=t([f("theme-hex-socket")],e);
