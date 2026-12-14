import { cn } from "@/utilities/cn";
import { PropsWithChildren } from "preact/compat";


export function AppLayout({ children }: PropsWithChildren) {

  return (
    <main className='size-full bg-bg'>
      <header className="w-full px-8 py-2 flex items-center gap-4">
        <h2 className="text-3xl">iEngineer</h2>
        <nav className="grow flex gap-2">
          <a className="px-4 py-2 bg-raised rounded-xl hover:bg-selected-500 cursor-pointer">Race Control</a>
          <a className="px-4 py-2 bg-sky-300 rounded-xl hover:bg-sky-500 cursor-pointer">Stream Control</a>
          <a className="px-4 py-2 bg-sky-300 rounded-xl hover:bg-sky-500 cursor-pointer">Data Explorer</a>
          <a className="px-4 py-2 bg-sky-300 rounded-xl hover:bg-sky-500 cursor-pointer">Overlays</a>
          <a className="px-4 py-2 bg-sky-300 rounded-xl hover:bg-sky-500 cursor-pointer">Preferences</a>
        </nav>
        <nav className="flex gap-2">
          <Indicator status={true}>Live</Indicator>
          <Indicator status={true}>Redis</Indicator>
          <Indicator status={true}>iRacing</Indicator>
          <Indicator status={true}>Client (Windows)</Indicator>
          <Indicator status={true}>Recording</Indicator>
        </nav>
        <div>
          <span>Thomas Kottke</span>
        </div>
      </header>
      <section></section>
      <main>
        { children }
      </main>
    </main>
  )
}

function Indicator({ children, status }: PropsWithChildren<{ status: boolean }>) {

  return (
    <span className="px-4 py-2 rounded-4xl">
      <span className={cn("size-4 rounded-full", status ? 'bg-green' : 'bg-red')} ></span>
      <span>{children}</span>
    </span>
  )
}