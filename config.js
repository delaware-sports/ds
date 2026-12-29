// Public by design: this key only allows watching. Saving needs the admin sign-in or a captain code (supabase/setup.sql).
window.DS = { url: 'https://tkiivicvorsippaldmyp.supabase.co', key: 'sb_publishable_Zq4AX_Cw-ujOhoZ0tCO5Cg_nw42Fq5u' };
// Before the teams are picked, this tournament's link shows only the banner, the players and how to win.
// The live scoreboard takes over by itself once both teams have all their players' names, or at `until`.
window.DS.intro = { '2027x7nro': {
  link: 'delaware-smash-2027', until: Date.parse('2027-01-02T17:30:00-05:00'),
  banner: 'delaware-smash-2027-banner.jpg', art: 'smash-photo.jpg', alt: 'Two players in red and blue in a table tennis rally. Delaware Smash 2027, Saturday, January 2, 5:30 PM to 10 PM, Nikhil’s Place. Invited players only.',
  captains: ['Harsh', 'Harish'], pick: 'Friday night',
  players: ['Jitendra', 'Jeston', 'Jayendra', 'Natarajan', 'Atharv', 'Ramu', 'Harsh', 'Harish', 'Chaitanya', 'Siva', 'Girish', 'Nikhil']
} };
