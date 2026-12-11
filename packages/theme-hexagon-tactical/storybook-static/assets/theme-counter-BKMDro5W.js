import{i as c,a as u,b as h}from"./lit-element-De-BZKnp.js";import{t as m,n as p,a as v}from"./theme-styles-8LjLTjjR.js";var b=Object.defineProperty,f=Object.getOwnPropertyDescriptor,o=(i,r,s,a)=>{for(var e=a>1?void 0:a?f(r,s):r,n=i.length-1,l;n>=0;n--)(l=i[n])&&(e=(a?l(r,s,e):l(e))||e);return a&&e&&b(r,s,e),e};let t=class extends u{constructor(){super(...arguments),this.value="0",this.label=""}render(){return h`<span class="counter" aria-label=${this.label||this.value}>${this.value}</span>`}};t.styles=[m,c`
      :host {
        display: inline-block;
      }
      .counter {
        display: grid;
        place-items: center;
        min-width: 56px;
        height: 56px;
        padding: 0 10px;
        font-family: var(--font-sans);
        font-size: 2.125rem;
        font-weight: 700;
        color: var(--color-brand-500);
        background: var(--background-image-brackets);
      }
    `];o([p({type:String})],t.prototype,"value",2);o([p({type:String})],t.prototype,"label",2);t=o([v("theme-counter")],t);
