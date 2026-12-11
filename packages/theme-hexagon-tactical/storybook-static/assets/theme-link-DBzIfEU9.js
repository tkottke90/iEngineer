import{i as a,a as u,b as h}from"./lit-element-De-BZKnp.js";import{t as p,n as c,a as v}from"./theme-styles-8LjLTjjR.js";var b=Object.defineProperty,m=Object.getOwnPropertyDescriptor,f=(l,t,i,s)=>{for(var e=s>1?void 0:s?m(t,i):t,n=l.length-1,o;n>=0;n--)(o=l[n])&&(e=(s?o(t,i,e):o(e))||e);return s&&e&&b(t,i,e),e};let r=class extends u{constructor(){super(...arguments),this.href="#"}render(){return h`<a
      href=${this.href}
      class="font-sans text-brand-500 hover:text-brand-400 underline decoration-2 underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 focus-visible:outline-offset-2"
      ><slot></slot
    ></a>`}};r.styles=[p,a`
      :host {
        display: inline;
      }
    `];f([c({type:String})],r.prototype,"href",2);r=f([v("theme-link")],r);
