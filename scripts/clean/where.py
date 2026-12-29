"""Where the fitted numbers of the clean model are kept. Everything else is read from and written to the
folder the scripts run in, data/odm, under clean/."""
import os
FITTED = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fitted', '')
