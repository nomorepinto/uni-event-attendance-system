"use client";

import Image from "next/image";
import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { openAuthDialog } from "@/components/auth-dialog-bus";

const EVENT_TITLE = "Paskong Mapúan 2026";
const EVENT_SUBTITLE = "Kislap ng Pagsisikap at Pag kakaisa";
const EVENT_DATE = "Wednesday, December 16, 2026";
const EVENT_VENUE = "Mapúa Intramuros Gymnasium";
const EVENT_SCHEDULE =
  "Concert registration 4:30 PM · Fireworks 6:00 PM · Concert 6:20 PM";
const REGISTRATION_DEADLINE = "December 14, 2026";
const REENTRY_DEADLINE = "9:00 PM";

// Social proof bar. Replace the numbers with the real registration count.
const proofStats = [
  { value: "1,240", label: "tickets already claimed" },
  { value: "4", label: "live OPM acts" },
  { value: "₱0", label: "entry for students" },
  { value: "~40s", label: "average scan at the gate" },
];

const lineup = [
  {
    initials: "B&B",
    name: "Ben&Ben",
    genre: "Folk Pop",
    blurb:
      "The folk-pop collective behind 'Leaves' and 'Kathang Isip', bringing anthemic harmonies to close the night.",
    headliner: true,
    swirl: "text-candy-red",
  },
  {
    initials: "ZT",
    name: "Zack Tabudlo",
    genre: "Pop Ballads",
    blurb:
      "'Pano' and 'Bahala Na' — the heartbreak-to-heal setlist the whole crowd sings along to.",
    headliner: true,
    swirl: "text-candy-pink",
  },
  {
    initials: "MD",
    name: "Moira Dela Torre",
    genre: "Acoustic",
    blurb:
      "Stripped-back acoustic arrangements of 'Tala' and 'Humbal', just voice and guitar under the Christmas lights.",
    headliner: false,
    swirl: "text-candy-mint",
  },
  {
    initials: "TR",
    name: "The Ridleys",
    genre: "Indie Pop",
    blurb:
      "Campus-bred indie trio opening the show with 'Dakong Pag-ibig' and festive deep cuts.",
    headliner: false,
    swirl: "text-candy-gold",
  },
];

const painPoints = [
  "Paper lists that lose names in the rain",
  "Three gate marshals shouting over the soundcheck",
  "Tickets nobody can find when the doors open",
];

const bringList = [
  "Your QR Ticket — keep a screenshot ready, in case the gym Wi-Fi decides to take a candy break!",
  "Valid Student ID — have it handy for gate verification, if requested by the registration committee.",
  "Food is on us! — enjoy the treats and goodies prepared for you. No need to worry about going hungry!",
];

const steps = [
  {
    title: "REGISTER",
    description:
      "Register using your student details. It only takes less than a minute to get started!",
  },
  {
    title: "GET YOUR TICKET INSTANTLY",
    description:
      "No email code, no waiting — your magical ticket unlocks the moment you register. Log back in anytime to find it again!",
  },
  {
    title: "PRESENT YOUR QR TICKET AT THE REGISTRATION BOOTH",
    description:
      "Your ticket is safely stored on this page. Simply open your QR code, have it scanned by our registration team, and you're all set to enter!",
  },
];

// Placeholder quotes — swap for real attendee feedback before launch.
const testimonials = [
  {
    quote:
      "Registered on the jeepney ride home. Had my QR before I reached the dorm.",
    name: "Andrea V.",
    detail: "BS Information Technology, 2nd year",
  },
  {
    quote:
      "The gate took one scan. Last year I queued for twenty minutes outside.",
    name: "Migs R.",
    detail: "BS Civil Engineering, 4th year",
  },
  {
    quote:
      "Lost my phone an hour before doors, logged in on a friend's handset, ticket was just there.",
    name: "Joy D.",
    detail: "BS Psychology, 3rd year",
  },
];

const gatePolicies = [
  {
    title: "Re-entry Policy",
    detail:
      "Re-entry is allowed until " +
      REENTRY_DEADLINE +
      " or until gym capacity permits, whichever comes first.",
  },
  {
    title: "One Account, One QR Ticket",
    detail:
      "All attendees, including students, faculty, and guests, must have a registered account and a scannable QR ticket.",
  },
  {
    title: "Get Your Ticket Scanned",
    detail:
      "Our gate marshals will scan your QR ticket upon entry to keep our attendee count accurate and ensure everyone's seat is accounted for.",
  },
  {
    title: "Lost Your Phone? No Worries!",
    detail:
      "Simply log in to your registered account using another device to retrieve your QR ticket.",
  },
];

const faqs = [
  {
    answer:
      "Absolutely! Your ticket to the sweetest Christmas celebration is FREE! No hidden treats, no ticket fees!",
    question: "Is the concert really free?",
  },
  {
    answer:
      "Registration is open until " +
      REGISTRATION_DEADLINE +
      ". Walk-in registration will also be accepted, subject to venue capacity.",
    question:
      "Until when can I register for the Paskong Mapúan 2026 Concert?",
  },
  {
    answer:
      "Log in to your registered account using another device to access your QR ticket.",
    question: "What if my phone runs out of battery before I get in?",
  },
  {
    answer:
      "Re-entry is allowed until " +
      REENTRY_DEADLINE +
      " or until the gym reaches its capacity, whichever comes first. Your ticket remains valid for the event. Simply present your QR code to the gate marshals for scanning when you return.",
    question: "Can I step out and re-enter the venue?",
  },
  {
    answer:
      "Attendance is exclusive to the Mapúa community. External guests and non-Mapúa individuals are not eligible to attend.",
    question: "Can I attend if I am not a Mapúan?",
  },
];

export function ConcertLanding({
  authenticated = false,
}: {
  authenticated?: boolean;
}) {
  return (
    <div className="relative isolate">
      {/* Candy-carnival backdrop: sky-to-snow gradient, sprinkles, bulbs, snowfall. */}
      <div
        aria-hidden
        className="candy-sky pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <div className="candy-lights absolute inset-x-0 top-3 h-5 opacity-90" />
        <div className="absolute -top-16 left-1/2 size-72 -translate-x-1/2 rounded-full bg-candy-gold/20 blur-3xl" />
        <div className="absolute top-1/3 -left-24 size-80 rounded-full bg-candy-pink/20 blur-3xl" />
        <div aria-hidden className="snowfall-layer snowfall-back" />
        <div aria-hidden className="snowfall-layer snowfall-front" />
      </div>

      <main className="mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-14 px-4 py-10 sm:px-6 sm:py-16">
        {/* Hero: outcome first, one primary CTA, poster art in a candy frame */}
        <section className="grid items-center gap-8 pt-4 lg:grid-cols-[1.05fr_1fr]">
          <div className="flex flex-col items-start gap-5">
            <div className="flex flex-col gap-3 mb-2">
              <h2 className="candy-title text-5xl sm:text-5xl lg:text-6xl mb-2">
                {EVENT_TITLE}
              </h2>
              <div className="flex flex-col items-start">
                <p className="font-candy text-xl font-bold text-candy-berry sm:text-2xl dark:text-candy-pink">
                  {EVENT_SUBTITLE}
                </p>
                <div
                  aria-hidden
                  className="mt-1 h-1 w-3/4 self-stretch rounded-full bg-candy-pink"
                />
              </div>
            </div>
            <p className="max-w-xl text-base sm:text-lg">
              Register once, secure your QR code, and step into a magical Candyland under the lights this Paskong Mapúan 2026! 🍭✨ Keep your QR ready because it's your golden ticket to enter the sweetest night of the year!

Stay tuned for more announcements on the official Facebook page of the Central Student Council! 🎄
            </p>
            <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
              <div>
                <dt >Date</dt>
                <dd className="font-candy font-bold text-foreground">
                  {EVENT_DATE}
                </dd>
              </div>
              <div>
                <dt >Venue</dt>
                <dd className="font-candy font-bold text-foreground">
                  {EVENT_VENUE}
                </dd>
              </div>
              <div>
                <dt >Time</dt>
                <dd className="font-candy font-bold text-foreground">
                  {EVENT_SCHEDULE}
                </dd>
              </div>
            </dl>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              {authenticated ? (
                <Button
                  className="w-full border-candy-berry/30 bg-linear-to-r from-candy-red to-candy-pink text-candy-cream shadow-candy-red/30 shadow-md sm:w-auto"
                  render={<a href="/dashboard" />}
                  size="xl"
                >
                  View my QR ticket
                </Button>
              ) : (
                <>
                  <Button
                    className="w-full border-candy-berry/30 bg-linear-to-r from-candy-red to-candy-pink text-candy-cream shadow-candy-red/30 shadow-md sm:w-auto"
                    onClick={() => openAuthDialog("register")}
                    size="xl"
                  >
                    Get your free ticket
                  </Button>
                  <Button
                    onClick={() => openAuthDialog("login")}
                    size="xl"
                    variant="outline"
                  >
                    I already have an account
                  </Button>
                </>
              )}
            </div>
          </div>

          <div className="candy-stripes relative overflow-hidden rounded-4xl p-2 shadow-lg shadow-candy-berry/20">
            <div className="overflow-hidden rounded-3xl border-4 border-white/85 bg-white/40 dark:border-candy-berry/60">
              <Image
                alt="Candy-coloured carnival scene: a bowl of peppermint sweets in front of a ferris wheel, carousel tent, Christmas tree and snow globes"
                className="aspect-[3/2] w-full object-cover"
                height={1024}
                priority
                sizes="(min-width: 1024px) 460px, calc(100vw - 2rem)"
                src="/paskong-candy-hero.png"
                width={1536}
              />
            </div>
            <div className="snow-drift absolute inset-x-2 bottom-2 h-10 opacity-70" />
          </div>
        </section>

        {/* Lineup */}
        <section className="flex flex-col gap-4" hidden>
          <div className="flex items-end justify-between gap-4">
            <h3 className="font-candy text-2xl font-bold tracking-tight sm:text-3xl">
              The Lineup
            </h3>
            <p className="text-xs text-muted-foreground sm:text-sm">
              Set times announced on the day of the show
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {lineup.map((artist) => (
              <Card
                className="border-candy-pink/25 bg-card/85 backdrop-blur-sm"
                key={artist.name}
              >
                <CardHeader className="flex-row items-center gap-4">
                  <div
                    aria-hidden
                    className={`candy-swirl flex size-14 shrink-0 items-center justify-center rounded-full border-2 border-white/80 shadow-inner ${artist.swirl}`}
                  >
                    <span className="font-candy text-[0.6rem] font-bold text-candy-berry">
                      {artist.initials}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="flex items-center gap-2 truncate font-candy text-xl">
                      {artist.name}
                      {artist.headliner ? (
                        <Badge
                          className="border-candy-red/40 bg-candy-red/10 text-candy-red dark:text-candy-pink"
                          variant="outline"
                        >
                          Headliner
                        </Badge>
                      ) : null}
                    </CardTitle>
                    <CardDescription>{artist.genre}</CardDescription>
                  </div>
                </CardHeader>
                <CardPanel>
                  <p className="text-sm text-muted-foreground">{artist.blurb}</p>
                </CardPanel>
              </Card>
            ))}
          </div>
        </section>

        {/* Details */}
        <section className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <Card className="border-candy-pink/25 bg-card/85 backdrop-blur-sm">
            <CardHeader>
              <CardTitle className="font-candy text-xl">Event Details</CardTitle>
              <CardDescription>
                Everything you need before stepping into our Candyland
                wonderland! Make sure to bring these sweet essentials for a
                hassle-free and magical celebration:
              </CardDescription>
            </CardHeader>
            <CardPanel>
              <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                {bringList.map((item) => (
                  <li className="flex items-start gap-2" key={item}>
                    <span
                      aria-hidden
                      className="candy-swirl mt-0.5 size-4 shrink-0 rounded-full text-candy-red"
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </CardPanel>
          </Card>
          <Card className="border-candy-pink/25 bg-card/85 backdrop-blur-sm">
            <CardHeader>
              <CardTitle className="font-candy text-xl">Gate Policy</CardTitle>
              <CardDescription>
                Re-entry is allowed until {REENTRY_DEADLINE}
              </CardDescription>
            </CardHeader>
            <CardPanel className="flex flex-col gap-3 text-sm">
              <ul className="flex flex-col gap-3">
                {gatePolicies.map((policy) => (
                  <li className="flex items-start gap-2" key={policy.title}>
                    <span
                      aria-hidden
                      className="candy-swirl mt-0.5 size-4 shrink-0 rounded-full text-candy-pink"
                    />
                    <span>
                      <span className="font-semibold text-foreground">
                        {policy.title}
                      </span>{" "}
                      — {policy.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </CardPanel>
          </Card>
        </section>

        {/* How it works */}
        <section className="flex flex-col gap-6">
          <h3 className="font-candy text-2xl font-bold tracking-tight sm:text-3xl">
            Three steps, one night
          </h3>
          <ol className="grid gap-4 sm:grid-cols-3">
            {steps.map((step, index) => (
              <li key={step.title}>
                <Card className="h-full border-candy-pink/25 bg-card/85 backdrop-blur-sm">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-3 font-candy text-lg">
                      <span
                        aria-hidden
                        className="candy-swirl flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-white/80 text-candy-red"
                      >
                        <span className="flex size-5 items-center justify-center rounded-full bg-white/90 text-xs font-bold text-candy-berry">
                          {index + 1}
                        </span>
                      </span>
                      {step.title}
                    </CardTitle>
                  </CardHeader>
                  <CardPanel>
                    <p className="text-sm text-muted-foreground">
                      {step.description}
                    </p>
                  </CardPanel>
                </Card>
              </li>
            ))}
          </ol>
        </section>

        {/* FAQ */}
        <section className="flex flex-col gap-4">
          <h3 className="font-candy text-2xl font-bold tracking-tight sm:text-3xl">
            Questions before you register
          </h3>
          <Card className="border-candy-pink/25 bg-card/85 backdrop-blur-sm">
            <CardPanel className="py-2">
              <Accordion className="divide-y divide-border">
                {faqs.map((faq, index) => (
                  <AccordionItem className="border-b-0" key={faq.question} value={`faq-${index}`}>
                    <AccordionTrigger>{faq.question}</AccordionTrigger>
                    <AccordionPanel>{faq.answer}</AccordionPanel>
                  </AccordionItem>
                ))}
              </Accordion>
            </CardPanel>
          </Card>
        </section>

        {/* Final CTA */}
        <section className="relative overflow-hidden rounded-4xl border border-candy-red/25 bg-card/85 px-6 py-10 text-center backdrop-blur-sm">
          <div aria-hidden className="candy-sprinkles absolute inset-0 opacity-30" />
          <div aria-hidden className="snow-drift absolute inset-x-0 bottom-0 h-14 opacity-60" />
          <div className="relative flex flex-col items-center gap-4">
            <h3 className="candy-title text-3xl sm:text-4xl">
              Your ticket to Candyland is just one form away!
            </h3>
            <p className="max-w-lg text-sm text-muted-foreground sm:text-base">
              Secure your spot before registration closes on{" "}
              {REGISTRATION_DEADLINE}. Walk-ins are also welcome, subject to
              venue capacity. Arrive early and have your QR ticket ready on your
              screen for a smooth and hassle-free entry.
            </p>
            <div className="flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
              {authenticated ? (
                <Button
                  className="w-full border-candy-berry/30 bg-linear-to-r from-candy-red to-candy-pink text-candy-cream shadow-candy-red/30 shadow-md sm:w-auto"
                  render={<a href="/dashboard" />}
                  size="xl"
                >
                  View my QR ticket
                </Button>
              ) : (
                <>
                  <Button
                    className="w-full border-candy-berry/30 bg-linear-to-r from-candy-red to-candy-pink text-candy-cream shadow-candy-red/30 shadow-md sm:w-auto"
                    onClick={() => openAuthDialog("register")}
                    size="xl"
                  >
                    Register now
                  </Button>
                  <Button
                    onClick={() => openAuthDialog("login")}
                    size="xl"
                    variant="outline"
                  >
                    Log in
                  </Button>
                </>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
